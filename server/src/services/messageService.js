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
 * Sets, changes or removes (`emoji === null`) one person's reaction on a message in one atomic update.
 * A single update pipeline removes any old entry for this user and appends the new one, so double clicks or two open tabs
 * can never leave two reactions from the same person. The message is scoped to the chat so a foreign message id is ignored.
 */
const setReaction = async ({ chat, userId, messageId, emoji }) => {
	const userObjectId = new mongoose.Types.ObjectId(String(userId));
	const next = emoji ? [{ user: userObjectId, emoji }] : [];
	const updated = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id },
		[
			{
				$set: {
					reactions: {
						$concatArrays: [
							{
								$filter: {
									input: { $ifNull: ['$reactions', []] },
									as: 'reaction',
									cond: { $ne: ['$$reaction.user', userObjectId] },
								},
							},
							next,
						],
					},
					reactionVersion: { $add: [{ $ifNull: ['$reactionVersion', 0] }, 1] },
				},
			},
		],
		{ new: true }
	).lean();
	if (!updated) return null;

	const dto = toMessageDto(updated);
	const payload = { chatId: String(chat._id), messageId: dto._id, reactions: dto.reactions, version: updated.reactionVersion };
	emitToUser(userId, 'messageReactions', payload);
	emitToUser(otherParticipant(chat, userId), 'messageReactions', payload);
	return payload;
};

module.exports = { createMessage, advanceStatus, setReaction, isOnline };
