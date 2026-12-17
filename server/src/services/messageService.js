const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');
const { parseReactionEmoji, formatReactions } = require('../utils/reactions');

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

/**
 * Sets, changes, or removes a user's reaction on a message and pushes the updated list to every participant.
 * Uses an atomic pipeline update so concurrent reactions from both participants never overwrite each other.
 */
const setReaction = async ({ chat, messageId, userId, emoji }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const normalized = parseReactionEmoji(emoji);

	const userObjectId = new mongoose.Types.ObjectId(String(userId));
	const filter = { _id: new mongoose.Types.ObjectId(String(messageId)), chat: chat._id };
	const update =
		normalized === null
			? { $pull: { reactions: { user: userObjectId } } }
			: [
					{
						$set: {
							reactions: {
								$concatArrays: [
									{
										$filter: {
											input: { $ifNull: ['$reactions', []] },
											as: 'r',
											cond: { $ne: ['$$r.user', userObjectId] },
										},
									},
									[{ user: userObjectId, emoji: normalized }],
								],
							},
						},
					},
				];

	const updated = await Message.findOneAndUpdate(filter, update, { new: true, projection: { _id: 1, reactions: 1 } }).lean();
	if (!updated) throw new HttpError(404, 'Message not found');

	const payload = {
		chatId: String(chat._id),
		messageId: String(updated._id),
		reactions: formatReactions(updated.reactions),
	};
	for (const participantId of chat.participants) {
		emitToUser(participantId, 'messageReaction', payload);
	}
	return payload;
};

module.exports = { createMessage, advanceStatus, setReaction, isOnline };
