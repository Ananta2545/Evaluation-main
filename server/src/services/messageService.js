const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, findChatFor, otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

const MAX_REACTION_LENGTH = 16;

/**
 * Toggles or changes a user's reaction on a message (one reaction per user per message).
 * Reacting with the same emoji removes it; reacting with a different emoji replaces it.
 * Broadcasts `messageReaction` to both participants so all open tabs/devices stay in sync.
 */
const toggleReaction = async ({ messageId, userId, emoji }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const normalized = typeof emoji === 'string' ? emoji.trim() : '';
	if (!normalized || normalized.length > MAX_REACTION_LENGTH) {
		throw new HttpError(400, 'Invalid reaction emoji');
	}

	const message = await Message.findById(messageId);
	if (!message) throw new HttpError(404, 'Message not found');

	const chat = await findChatFor(message.chat, userId);
	if (!chat) throw new HttpError(404, 'Message not found');

	const me = String(userId);
	const existing = message.reactions.find((r) => String(r.user) === me);
	if (existing && existing.emoji === normalized) {
		message.reactions = message.reactions.filter((r) => String(r.user) !== me);
	} else if (existing) {
		existing.emoji = normalized;
	} else {
		message.reactions.push({ user: userId, emoji: normalized });
	}
	await message.save();

	const reactions = message.reactions.map((r) => ({ user: String(r.user), emoji: r.emoji }));
	const payload = { chatId: String(chat._id), messageId: String(message._id), reactions };
	emitToUser(userId, 'messageReaction', payload);
	emitToUser(otherParticipant(chat, userId), 'messageReaction', payload);
	return payload;
};

module.exports = { createMessage, advanceStatus, toggleReaction, isOnline };
