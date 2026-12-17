const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		let replyToId = null;
		if (replyTo) {
			if (!mongoose.isValidObjectId(replyTo)) throw new HttpError(400, 'Invalid reply target');
			const original = await Message.findOne({ _id: replyTo, chat: chat._id }, { _id: 1 }).lean();
			if (!original) throw new HttpError(400, 'Reply target not found in this chat');
			replyToId = original._id;
		}
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo: replyToId });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	await message.populate('replyTo', 'content attachments sender type deletedAt isDeleted');
	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto };
};

/**
 * Sets (or changes/removes) one person's reaction on one message.
 * An empty `emoji` removes that person's reaction; choosing another emoji replaces it, so there is at most one per person.
 * Everyone in the chat gets `messageReaction` with the same DTO, so both sides stay in sync live and after a reload.
 */
const setReaction = async ({ chatId, messageId, userId, emoji = '' }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');
	const clean = String(emoji ?? '').trim().slice(0, 16);

	const message = await Message.findOne({ _id: messageId, chat: chatId });
	if (!message) throw new HttpError(404, 'Message not found in this chat');

	const reactions = message.reactions || [];
	for (let i = reactions.length - 1; i >= 0; i -= 1) {
		const r = reactions[i];
		r.users = (r.users || []).filter((u) => String(u?._id || u) !== String(userId));
		if (!r.users.length) reactions.splice(i, 1);
	}
	if (clean) {
		const existing = reactions.find((r) => r.emoji === clean);
		if (existing) existing.users.push(userId);
		else reactions.push({ emoji: clean, users: [userId] });
	}
	message.markModified('reactions');
	await message.save();

	await message.populate('replyTo', 'content attachments sender type deletedAt isDeleted');
	const dto = toMessageDto(message);
	const chat = await Chat.findById(chatId).lean();
	if (chat) {
		emitToUser(String(userId), 'messageReaction', dto);
		const receiverId = otherParticipant(chat, userId);
		if (receiverId) emitToUser(receiverId, 'messageReaction', dto);
	}
	return dto;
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

module.exports = { createMessage, setReaction, advanceStatus, isOnline };
