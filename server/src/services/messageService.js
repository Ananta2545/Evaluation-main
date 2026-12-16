const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const HttpError = require('../utils/httpError');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');
const { removeUploads } = require('../middleware/upload');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
// How long after sending a message its sender can still delete it for everyone (the client hides the option after the same time)
const DELETE_FOR_EVERYONE_MS = 60 * 60 * 1000;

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

/** Hides a message from `userId` only. Their other open apps hide it too; the other person is not told. */
const deleteForMe = async ({ chat, userId, messageId }) => {
	const { matchedCount } = await Message.updateOne({ _id: messageId, chat: chat._id }, { $addToSet: { deletedFor: userId } });
	if (!matchedCount) throw new HttpError(404, 'Message not found');
	emitToUser(userId, 'messageDeleted', { chatId: String(chat._id), messageId, scope: 'me' });
};

/** Empties a message for both people and removes its files. Only its sender can, within DELETE_FOR_EVERYONE_MS. */
const deleteForEveryone = async ({ chat, userId, messageId }) => {
	const message = await Message.findOne({ _id: messageId, chat: chat._id }, { sender: 1, createdAt: 1 }).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	if (String(message.sender) !== String(userId)) throw new HttpError(403, 'You can only delete your own messages for everyone');
	if (Date.now() - message.createdAt.getTime() > DELETE_FOR_EVERYONE_MS) throw new HttpError(403, 'This message is too old to delete for everyone');

	const deletedAt = new Date();
	// Returns the message as it was before, so its files are known. `deletedAt: null` lets only the first of two
	// simultaneous deletes (double click, two tabs) through: for the second there is nothing left to do.
	const before = await Message.findOneAndUpdate({ _id: messageId, deletedAt: null }, { $set: { deletedAt, content: '', attachments: [] } }).lean();
	if (!before) return;
	await removeUploads(before.attachments);

	const event = { chatId: String(chat._id), messageId, scope: 'everyone', deletedAt };
	emitToUser(userId, 'messageDeleted', event);
	emitToUser(otherParticipant(chat, userId), 'messageDeleted', event);
};

const deleteByScope = { me: deleteForMe, everyone: deleteForEveryone };

const deleteMessage = async ({ chat, userId, messageId, scope }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	if (!Object.hasOwn(deleteByScope, scope)) throw new HttpError(400, 'Choose who to delete the message for');
	await deleteByScope[scope]({ chat, userId, messageId });
};

module.exports = { createMessage, advanceStatus, deleteMessage, isOnline };
