const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const MAX_MESSAGE_LENGTH = 4000;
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
 * Edits a text message sent by `senderId` within the 15-minute edit window and notifies both users live.
 */
const editMessage = async ({ messageId, senderId, content }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const trimmed = String(content ?? '').trim();
	if (!trimmed) throw new HttpError(400, 'Message cannot be empty');
	if (trimmed.length > MAX_MESSAGE_LENGTH) throw new HttpError(400, `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)`);

	const message = await Message.findById(messageId);
	if (!message) throw new HttpError(404, 'Message not found');

	// Verify caller belongs to the chat before revealing anything about ownership or message state
	const chat = await requireChatFor(message.chat, senderId);
	if (String(message.sender) !== String(senderId)) throw new HttpError(403, 'Only the sender can edit this message');
	if ((message.type || 'text') !== 'text' || (!message.content && message.attachments?.length)) {
		throw new HttpError(400, 'Only text messages can be edited');
	}
	if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS) {
		throw new HttpError(403, 'Messages can only be edited within 15 minutes');
	}

	if (message.content === trimmed) {
		return { message, dto: toMessageDto(message) };
	}

	message.content = trimmed;
	message.editedAt = new Date();
	await message.save();

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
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

module.exports = { EDIT_WINDOW_MS, createMessage, editMessage, advanceStatus, isOnline };
