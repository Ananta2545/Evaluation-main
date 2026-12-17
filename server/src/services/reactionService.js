const mongoose = require('mongoose');
const Message = require('../models/message.model');
const MessageReaction = require('../models/messageReaction.model');
const { QUICK_REACTIONS, isValidUnicodeEmoji } = require('../models/messageReaction.model');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');

let reactionSeq = 0;
const nextSeq = () => ++reactionSeq;

const assertValidEmoji = (emoji) => {
	if (!isValidUnicodeEmoji(emoji)) {
		throw new HttpError(400, 'Unsupported reaction emoji');
	}
};

const rankEmoji = (emoji) => {
	const idx = QUICK_REACTIONS.indexOf(emoji);
	return idx === -1 ? QUICK_REACTIONS.length : idx;
};

/** Verifies the message exists and the authenticated user is a participant of its chat. */
const requireMessageAccess = async (messageId, userId) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findById(messageId).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(message.chat, userId);
	return { message, chat };
};

/** Returns a Map<messageIdString, Array<{ emoji, count, userIds }>> for a list of message ids. */
const getReactionsForMessages = async (messageIds) => {
	const result = new Map();
	const validIds = (messageIds || [])
		.filter((id) => isId(String(id)))
		.map((id) => new mongoose.Types.ObjectId(String(id)));
	if (!validIds.length) return result;

	const rows = await MessageReaction.aggregate([
		{ $match: { message_id: { $in: validIds } } },
		{ $sort: { created_at: 1, _id: 1 } },
		{
			$group: {
				_id: { message_id: '$message_id', emoji: '$emoji' },
				count: { $sum: 1 },
				userIds: { $push: { $toString: '$user_id' } },
				firstCreatedAt: { $first: '$created_at' },
			},
		},
		{ $sort: { firstCreatedAt: 1, '_id.emoji': 1 } },
	]);

	for (const row of rows) {
		const msgId = String(row._id.message_id);
		const list = result.get(msgId) || [];
		list.push({
			emoji: row._id.emoji,
			count: row.count,
			userIds: row.userIds,
			firstCreatedAt: new Date(row.firstCreatedAt).getTime(),
		});
		result.set(msgId, list);
	}
	for (const [msgId, list] of result.entries()) {
		list.sort((a, b) => rankEmoji(a.emoji) - rankEmoji(b.emoji) || a.firstCreatedAt - b.firstCreatedAt || a.emoji.localeCompare(b.emoji));
		result.set(
			msgId,
			list.map(({ emoji, count, userIds }) => ({ emoji, count, userIds }))
		);
	}
	return result;
};

const getReactionsForMessage = async (messageId) => {
	const map = await getReactionsForMessages([messageId]);
	return map.get(String(messageId)) || [];
};

const broadcastReactionUpdate = (chat, messageId, reactions, seq) => {
	const payload = {
		chatId: String(chat._id),
		messageId: String(messageId),
		reactions,
		seq,
	};
	for (const participantId of chat.participants) {
		emitToUser(String(participantId), 'message_reaction', payload);
	}
	return payload;
};

/** Atomically adds or updates the user's single reaction on a message and broadcasts the updated state. */
const setReaction = async ({ messageId, userId, emoji }) => {
	assertValidEmoji(emoji);
	const { message, chat } = await requireMessageAccess(messageId, userId);

	try {
		await MessageReaction.findOneAndUpdate(
			{ message_id: message._id, user_id: userId },
			{ $set: { emoji } },
			{ upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
		);
	} catch (err) {
		// If two concurrent upserts race on initial insert, retry the update on the winning document
		if (err.code !== 11000) throw err;
		await MessageReaction.findOneAndUpdate(
			{ message_id: message._id, user_id: userId },
			{ $set: { emoji } },
			{ new: true, runValidators: true }
		);
	}

	const reactions = await getReactionsForMessage(message._id);
	const seq = nextSeq();
	broadcastReactionUpdate(chat, message._id, reactions, seq);
	return { chatId: String(chat._id), messageId: String(message._id), reactions, seq };
};

/** Atomically removes the user's reaction from a message (if present) and broadcasts the updated state. */
const removeReaction = async ({ messageId, userId }) => {
	const { message, chat } = await requireMessageAccess(messageId, userId);
	await MessageReaction.deleteOne({ message_id: message._id, user_id: userId });

	const reactions = await getReactionsForMessage(message._id);
	const seq = nextSeq();
	broadcastReactionUpdate(chat, message._id, reactions, seq);
	return { chatId: String(chat._id), messageId: String(message._id), reactions, seq };
};

module.exports = {
	QUICK_REACTIONS,
	isValidUnicodeEmoji,
	requireMessageAccess,
	getReactionsForMessages,
	getReactionsForMessage,
	setReaction,
	removeReaction,
};
