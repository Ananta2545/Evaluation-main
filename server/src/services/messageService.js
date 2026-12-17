const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const HttpError = require('../utils/httpError');
const { otherParticipant, requireChatFor } = require('../utils/chatAccess');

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
		if (String(message.sender) !== String(senderId) || !message.chat.equals(chat._id)) throw new Error('Message id already used');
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

const allowedEmojis = Message.schema.path('reactions').schema.path('emoji').enumValues;

const reactToMessage = async ({ chatId, messageId, userId, emoji }) => {
	if (![chatId, messageId].every((id) => typeof id === 'string' && mongoose.isObjectIdOrHexString(id))) {
		throw new HttpError(400, 'Invalid chat or message ID');
	}
	if (emoji !== null && !allowedEmojis.includes(emoji)) throw new HttpError(400, 'Unsupported reaction');
	const chat = await requireChatFor(chatId, userId);
	const user = new mongoose.Types.ObjectId(userId);

	// Replace only my entry in a single database write, even if both people react at once.
	const others = { $filter: { input: { $ifNull: ['$reactions', []] }, as: 'r', cond: { $ne: ['$$r.user', user] } } };
	const message = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id },
		[{
			$set: {
				reactions: emoji === null ? others : { $concatArrays: [others, [{ user, emoji }]] },
				reactionVersion: { $add: [{ $ifNull: ['$reactionVersion', 0] }, 1] },
			},
		}],
		{ new: true }
	);
	if (!message) throw new HttpError(404, 'Message not found');

	const dto = toMessageDto(message);
	for (const participant of chat.participants) emitToUser(participant, 'messageReactions', dto);
};

module.exports = { createMessage, advanceStatus, reactToMessage, isOnline };
