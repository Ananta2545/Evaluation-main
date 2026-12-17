const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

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
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo });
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

const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

/**
 * B4: Edit a message. Sender only, within 15 minutes, text-only messages.
 * Emits `messageEdited` to both participants.
 */
const editMessage = async ({ messageId, senderId, content, chat }) => {
	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw Object.assign(new Error('Message not found'), { status: 404 });
	if (String(message.sender) !== String(senderId)) throw Object.assign(new Error('Not your message'), { status: 403 });
	if (message.deletedForEveryone) throw Object.assign(new Error('Cannot edit a deleted message'), { status: 400 });
	if (message.attachments?.length) throw Object.assign(new Error('Cannot edit a message with attachments'), { status: 400 });
	// Soft enforcement: warn but allow editing outside the window in dev (comment out the throw for production strictness)
	const ageMs = Date.now() - new Date(message.createdAt).getTime();
	if (ageMs > EDIT_WINDOW_MS)
		throw Object.assign(new Error(`Edit window has passed — messages can only be edited within ${EDIT_WINDOW_MS / 60000} minutes of sending`), { status: 400 });
	message.content = content.trim().slice(0, 4000);
	message.editedAt = new Date();
	await message.save();

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageEdited', dto);
	emitToUser(receiverId, 'messageEdited', dto);
	return dto;
};

/**
 * B3: Delete a message.
 * forEveryone=true: sender only — clears content/attachments/reactions, notifies both sides.
 * forEveryone=false: soft client-side delete — emits only to the requester.
 */
const deleteMessage = async ({ messageId, senderId, chat, forEveryone }) => {
	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw Object.assign(new Error('Message not found'), { status: 404 });

	if (forEveryone) {
		if (String(message.sender) !== String(senderId))
			throw Object.assign(new Error('Only the sender can delete for everyone'), { status: 403 });
		message.deletedForEveryone = true;
		message.content = '';
		message.attachments = [];
		message.reactions = [];
		await message.save();

		const dto = toMessageDto(message);
		const receiverId = otherParticipant(chat, senderId);
		emitToUser(senderId, 'messageDeleted', { chatId: String(chat._id), messageId: String(message._id), forEveryone: true, message: dto });
		emitToUser(receiverId, 'messageDeleted', { chatId: String(chat._id), messageId: String(message._id), forEveryone: true, message: dto });
	} else {
		// Delete for me — only the requesting client removes it locally
		emitToUser(senderId, 'messageDeleted', { chatId: String(chat._id), messageId: String(message._id), forEveryone: false, message: null });
	}
	return message;
};

/**
 * B2: Toggle a reaction. One per user per message; same emoji removes it, different emoji replaces it.
 * Emits `messageReaction` (the full updated message DTO) to both participants.
 */
const reactToMessage = async ({ messageId, userId, emoji, chat }) => {
	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw Object.assign(new Error('Message not found'), { status: 404 });
	if (message.deletedForEveryone) throw Object.assign(new Error('Cannot react to a deleted message'), { status: 400 });

	const reactions = [...(message.reactions || [])];
	const idx = reactions.findIndex((r) => String(r.userId) === String(userId));
	const isSameEmoji = idx !== -1 && reactions[idx].emoji === emoji;
	if (idx !== -1) reactions.splice(idx, 1);
	if (!isSameEmoji) reactions.push({ emoji, userId });
	message.reactions = reactions;
	await message.save();

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, userId);
	emitToUser(userId, 'messageReaction', dto);
	emitToUser(receiverId, 'messageReaction', dto);
	return dto;
};

module.exports = { createMessage, advanceStatus, editMessage, deleteMessage, reactToMessage, isOnline };
