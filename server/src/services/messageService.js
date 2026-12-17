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
 *    of the same message can't be saved twice, even when two tabs flush an offline outbox concurrently)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived` (only on first insert so retries never duplicate unread counts)
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	let isDuplicate = false;

	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		isDuplicate = true;
		if (String(message.sender) !== String(senderId) || String(message.chat) !== String(chat._id)) {
			throw new Error('Message id already used');
		}
	} else {
		try {
			message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
			await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
		} catch (err) {
			// Concurrent retry (e.g. two tabs flushing the same outbox item): resolve idempotently
			if (err && err.code === 11000) {
				message = await Message.findById(_id);
				if (!message || String(message.sender) !== String(senderId) || String(message.chat) !== String(chat._id)) {
					throw new Error('Message id already used');
				}
				isDuplicate = true;
			} else {
				throw err;
			}
		}
	}

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	if (!isDuplicate) emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto, isDuplicate };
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

module.exports = { createMessage, advanceStatus, isOnline };
