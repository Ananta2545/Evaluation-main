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
 * Edits a message within 15 minutes of its creation.
 * Only the original sender can edit the message.
 * Notifies both participants about the updated message.
 */
const editMessage = async ({ chat, senderId, messageId, content }) => {
	// Validate message ID
	if (!mongoose.isValidObjectId(messageId)) {
		throw new HttpError(400, 'Invalid message id');
	}

	// Validate message content
	if (
		typeof content !== 'string' ||
		!content.trim() ||
		content.trim().length > 4000
	) {
		throw new HttpError(400, 'Invalid message content');
	}

	// Find the message within the specified chat
	const message = await Message.findOne({
		_id: messageId,
		chat: chat._id,
	});

	if (!message) {
		throw new HttpError(404, 'Message not found');
	}

	// Only the original sender can edit the message
	if (String(message.sender) !== String(senderId)) {
		throw new HttpError(
			403,
			'You can only edit your own messages'
		);
	}

	// Enforce the 15-minute editing window
	if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) {
		throw new HttpError(
			403,
			'Messages can only be edited within 15 minutes'
		);
	}

	const newContent = content.trim();

	// Avoid unnecessary updates if content has not changed
	if (message.content === newContent) {
		return {
			message,
			dto: toMessageDto(message),
		};
	}

	// Update the message
	message.content = newContent;
	message.editedAt = new Date();

	await message.save();

	// Convert the saved message to a DTO
	const dto = toMessageDto(message);

	const receiverId = otherParticipant(chat, senderId);

	// Broadcast the edited message to both participants
	emitToUser(senderId, 'messageEdited', dto);
	emitToUser(receiverId, 'messageEdited', dto);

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

module.exports = { createMessage, editMessage, advanceStatus, isOnline };