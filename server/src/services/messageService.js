const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const MAX_LENGTH = 4000;
// How long after sending a message its sender may still edit it (assignment B4). The client shows the button for the same time.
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

/**
 * Changes the text of a message. Only its sender may, and only within EDIT_WINDOW_MS of sending, so an old
 * conversation can't be rewritten. The caller has already checked that `editorId` is in `chat`.
 * Both people get `messageEdited` (all their open apps), so the bubble and the chat-list preview update live.
 * Errors are HttpErrors whose message is safe to show to the user.
 */
const editMessage = async ({ chat, editorId, messageId, content }) => {
	const text = String(content ?? '').trim();
	if (!text) throw new HttpError(400, 'Message is empty');
	if (text.length > MAX_LENGTH) throw new HttpError(400, `Message is too long (max ${MAX_LENGTH} characters)`);
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');

	// Looked up inside this chat only, so a message id from another chat is simply "not found"
	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new HttpError(404, 'Message not found');
	if (String(message.sender) !== String(editorId)) throw new HttpError(403, 'You can only edit your own messages');
	if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) throw new HttpError(403, 'Messages can only be edited within 15 minutes of sending');

	// Saving the same text again is not an edit: nothing changes and "edited" is not shown
	if (message.content !== text) {
		message.content = text;
		message.editedAt = new Date();
		await message.save();
	}

	const dto = toMessageDto(message);
	emitToUser(editorId, 'messageEdited', dto);
	emitToUser(otherParticipant(chat, editorId), 'messageEdited', dto);
	return dto;
};

module.exports = { createMessage, advanceStatus, editMessage, isOnline };
