const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const EDIT_WINDOW_MS = 15 * 60 * 1000;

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

/**
 * Edits a text message. Only its sender can change it, only within 15 minutes, and only if it has no attachments.
 * The updated message is sent to both people's rooms so every open app updates in place.
 */
const editMessage = async ({ chat, messageId, senderId, content }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');

	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new HttpError(404, 'Message not found');
	if (String(message.sender) !== String(senderId)) throw new HttpError(403, 'You can only edit your own messages');
	if (message.type !== 'text') throw new HttpError(400, 'Only text messages can be edited');
	if (message.attachments?.length) throw new HttpError(400, 'Messages with attachments cannot be edited');

	const text = String(content ?? '').trim();
	if (!text) throw new HttpError(400, 'Message cannot be empty');
	if (text.length > 4000) throw new HttpError(400, 'Message is too long (max 4000 characters)');

	const cutoff = new Date(Date.now() - EDIT_WINDOW_MS);
	if (message.createdAt < cutoff) throw new HttpError(403, 'You can only edit a message within 15 minutes of sending');
	if (text === message.content) return { message, dto: toMessageDto(message) };

	// Filter again so a concurrent edit or a message crossing the 15-minute line cannot be changed by a stale request.
	const updated = await Message.findOneAndUpdate(
		{ _id: message._id, chat: chat._id, sender: senderId, type: 'text', createdAt: { $gte: cutoff } },
		{ $set: { content: text, editedAt: new Date() } },
		{ new: true, runValidators: true }
	);
	if (!updated) throw new HttpError(409, 'Message could not be edited; please reload');

	const dto = toMessageDto(updated);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageEdited', dto);
	emitToUser(receiverId, 'messageEdited', dto);
	return { message: updated, dto };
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

module.exports = { createMessage, editMessage, advanceStatus, isOnline };
