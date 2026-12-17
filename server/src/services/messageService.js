const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipants } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

const emitMessageToChat = (chat, senderId, dto) => {
	emitToUser(senderId, 'messageSent', dto);
	for (const p of otherParticipants(chat, senderId)) {
		emitToUser(String(p._id || p), 'newMessageReceived', dto);
	}
};

const emitStatusUpdates = (chatId, rows, status) => {
	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and receivers all use the same one (and a retry
 *    of the same message can't be saved twice)
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId) || String(message.chat) !== String(chat._id)) {
			throw new Error('Message id already used');
		}
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	emitMessageToChat(chat, senderId, dto);
	return { message, dto };
};

/** Persists a group activity notice (`type: 'system'`) and bumps `chat.lastActivityAt`. */
const sendSystemMessage = async ({ chat, senderId, content, broadcast = true }) => {
	const message = await Message.create({ chat: chat._id, sender: senderId, content, type: 'system', status: 'read' });
	await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	const dto = toMessageDto(message);
	if (broadcast) emitMessageToChat(chat, senderId, dto);
	return { message, dto };
};

// Recheck current membership after either a read or a removal so overlapping changes can settle the receipt.
const refreshGroupReadStatus = async (chatId, messageIds) => {
	const chat = await Chat.findById(chatId, { participants: 1 }).lean();
	if (!chat) return;
	const filter = { chat: chatId, type: { $ne: 'system' }, status: { $ne: 'read' } };
	if (messageIds) filter._id = { $in: messageIds };
	const rows = await Message.find(filter, { _id: 1, sender: 1, status: 1, readBy: 1 }).lean();
	const memberIds = chat.participants.map(String);
	const becameRead = [];
	const becameDelivered = [];
	for (const row of rows) {
		const otherIds = memberIds.filter((id) => id !== String(row.sender));
		const readSet = new Set((row.readBy || []).map(String));
		if (otherIds.length > 0 && otherIds.every((id) => readSet.has(id))) {
			becameRead.push(row);
		} else if (messageIds && row.status === 'sent') {
			becameDelivered.push(row);
		}
	}

	if (becameRead.length) {
		await Message.updateMany({ _id: { $in: becameRead.map((r) => r._id) }, status: { $ne: 'read' } }, { $set: { status: 'read' } });
		emitStatusUpdates(chatId, becameRead, 'read');
	}
	if (becameDelivered.length) {
		await Message.updateMany({ _id: { $in: becameDelivered.map((r) => r._id) }, status: 'sent' }, { $set: { status: 'delivered' } });
		emitStatusUpdates(chatId, becameDelivered, 'delivered');
	}
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const chat = await Chat.findById(chatId, { isGroup: 1, participants: 1 }).lean();
	if (!chat || !chat.participants.some((p) => String(p) === String(receiverId))) return [];

	const validIds = messageIds ? messageIds.filter((id) => mongoose.isValidObjectId(id)) : null;
	if (messageIds && !validIds.length) return [];

	const baseFilter = { chat: chatId, sender: { $ne: receiverId }, type: { $ne: 'system' } };
	if (validIds) baseFilter._id = { $in: validIds };

	if (!chat.isGroup) {
		const filter = {
			...baseFilter,
			status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
		};
		const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
		if (!rows.length) return [];
		await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });
		emitStatusUpdates(chatId, rows, status);
		return rows.map((r) => String(r._id));
	}

	if (status === 'delivered') {
		const rows = await Message.find({ ...baseFilter, deliveredTo: { $ne: receiverId } }, { _id: 1, sender: 1, status: 1 }).lean();
		if (!rows.length) return [];
		await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $addToSet: { deliveredTo: receiverId } });
		const newlyDelivered = rows.filter((r) => r.status === 'sent');
		if (newlyDelivered.length) {
			await Message.updateMany({ _id: { $in: newlyDelivered.map((r) => r._id) }, status: 'sent' }, { $set: { status: 'delivered' } });
			emitStatusUpdates(chatId, newlyDelivered, 'delivered');
		}
		return rows.map((r) => String(r._id));
	}

	// Group "read": mark this user as having read it; only flip aggregate `status` to 'read' once every other member has read it.
	const pending = await Message.find({ ...baseFilter, readBy: { $ne: receiverId } }, { _id: 1 }).lean();
	if (!pending.length) return [];
	const ids = pending.map((r) => r._id);
	await Message.updateMany({ _id: { $in: ids } }, { $addToSet: { deliveredTo: receiverId, readBy: receiverId } });
	await refreshGroupReadStatus(chatId, ids);
	return ids.map(String);
};

module.exports = { createMessage, sendSystemMessage, advanceStatus, refreshGroupReadStatus, emitMessageToChat, isOnline };
