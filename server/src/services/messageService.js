const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant, isId } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');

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
 * Sets, changes or removes (`emoji: null`) one person's reaction to a message, and tells both people live.
 * One reaction per person per message: the update is a single atomic pipeline that drops the caller's old
 * entry before adding the new one, so two tabs racing can never leave the same person reacting twice.
 * The caller must already be checked as a chat participant; here we only check the message is in that chat,
 * so a message id from another chat is "not found", never a way in.
 */
const setReaction = async ({ chat, messageId, userId, emoji }) => {
	if (!isId(messageId)) throw new HttpError(404, 'Message not found');
	// Checked here as well as in the controller: the pipeline update below skips Mongoose validators
	if (emoji !== null && !Message.REACTION_EMOJIS.includes(emoji)) throw new HttpError(400, 'Unsupported reaction');
	const me = new mongoose.Types.ObjectId(String(userId));
	const withoutMine = { $filter: { input: { $ifNull: ['$reactions', []] }, as: 'r', cond: { $ne: ['$$r.user', me] } } };
	const reactions = emoji ? { $concatArrays: [withoutMine, [{ user: me, emoji }]] } : withoutMine;
	// One atomic update-and-read: the emitted list is exactly what this request stored, never a stale snapshot
	const reactionsRev = { $add: [{ $ifNull: ['$reactionsRev', 0] }, 1] };
	const message = await Message.findOneAndUpdate({ _id: messageId, chat: chat._id }, [{ $set: { reactions, reactionsRev } }], { new: true, projection: { reactions: 1, reactionsRev: 1 } }).lean();
	if (!message) throw new HttpError(404, 'Message not found');

	const list = (message.reactions || []).map((r) => ({ user: String(r.user), emoji: r.emoji }));
	// Both people, all their open apps: the other person sees it live, my other tabs stay in sync
	const payload = { chatId: String(chat._id), messageId: String(messageId), reactions: list, reactionsRev: message.reactionsRev, actorId: String(userId) };
	emitToUser(userId, 'messageReaction', payload);
	emitToUser(otherParticipant(chat, userId), 'messageReaction', payload);
	return { reactions: list, reactionsRev: message.reactionsRev };
};

module.exports = { createMessage, advanceStatus, setReaction, isOnline };
