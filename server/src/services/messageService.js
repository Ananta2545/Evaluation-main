const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');
const { removeUploads } = require('../middleware/upload');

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

// "Delete for everyone" is allowed for this long after sending (WhatsApp-like, short enough that a reply is rarely orphaned)
const DELETE_FOR_EVERYONE_MS = 15 * 60 * 1000;
const DELETE_SCOPES = ['me', 'everyone'];

/**
 * Deletes a message of `chat` (the caller is already checked to be in it).
 *  - scope "me": hides it for `userId` only; their other open apps get `messageDeleted`
 *  - scope "everyone": the sender only, within DELETE_FOR_EVERYONE_MS; text and attachments are cleared, the files removed
 *    from disk, and both people's apps get `messageDeleted`
 * Deleting again is a no-op that still succeeds, so a double click or a retry is harmless.
 */
const deleteMessage = async ({ chat, userId, messageId, scope }) => {
	if (!DELETE_SCOPES.includes(scope)) throw new HttpError(400, 'Choose to delete "for me" or "for everyone"');
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const payload = { chatId: String(chat._id), messageId: String(messageId), scope };

	if (scope === 'me') {
		const { matchedCount } = await Message.updateOne({ _id: messageId, chat: chat._id }, { $addToSet: { deletedFor: userId } });
		if (!matchedCount) throw new HttpError(404, 'Message not found');
		emitToUser(userId, 'messageDeleted', payload);
		return payload;
	}

	// One conditional update: if two requests race, only one of them gets the old document and removes the files
	const cutoff = new Date(Date.now() - DELETE_FOR_EVERYONE_MS);
	const before = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id, sender: userId, deletedAt: null, createdAt: { $gte: cutoff } },
		{ $set: { deletedAt: new Date(), content: '', attachments: [] } }
	).lean();

	if (!before) {
		const message = await Message.findOne({ _id: messageId, chat: chat._id }, { sender: 1, deletedAt: 1 }).lean();
		if (!message) throw new HttpError(404, 'Message not found');
		if (String(message.sender) !== String(userId)) throw new HttpError(403, 'Only the sender can delete a message for everyone');
		if (message.deletedAt) return payload; // already deleted for everyone
		throw new HttpError(403, `Messages can only be deleted for everyone within ${DELETE_FOR_EVERYONE_MS / 60000} minutes`);
	}

	await removeUploads(before.attachments);
	chat.participants.forEach((p) => emitToUser(p, 'messageDeleted', payload));
	return payload;
};

module.exports = { createMessage, advanceStatus, deleteMessage, isOnline, DELETE_FOR_EVERYONE_MS };
