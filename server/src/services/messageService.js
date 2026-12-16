const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto, toReactionsDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { findChatFor, isId, otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');

// The only emojis a reaction may be. The client offers the same set; the server never trusts it.
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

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
 * The message and its chat, if `userId` is one of the chat's two people; otherwise null.
 * A stranger gets the same answer as for a message that does not exist, so ids cannot be probed.
 */
const findMessageFor = async (messageId, userId) => {
	if (!isId(messageId)) return null;
	const message = await Message.findById(messageId, { chat: 1 }).lean();
	if (!message) return null;
	const chat = await findChatFor(message.chat, userId);
	return chat ? { chat } : null;
};

// Tells both people (every open app of each) the message's full reaction list, so all screens agree.
const emitReactions = (chat, message) => {
	const payload = { chatId: String(chat._id), messageId: String(message._id), reactions: toReactionsDto(message.reactions) };
	chat.participants.forEach((p) => emitToUser(p, 'messageReaction', payload));
	return payload;
};

/**
 * Adds or changes my reaction on a message: one reaction per person, so reacting again replaces it.
 * The two updates are atomic and conditional, so two apps of the same person reacting at once
 * still leave exactly one entry for that person.
 */
const setReaction = async ({ messageId, userId, emoji }) => {
	if (!REACTION_EMOJIS.includes(emoji)) throw new HttpError(400, 'That reaction is not available');
	const found = await findMessageFor(messageId, userId);
	if (!found) throw new HttpError(404, 'Message not found');
	const { chat } = found;
	const me = new mongoose.Types.ObjectId(String(userId));

	let message = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id, 'reactions.user': me },
		{ $set: { 'reactions.$.emoji': emoji } },
		{ new: true }
	);
	if (!message) {
		message = await Message.findOneAndUpdate(
			{ _id: messageId, chat: chat._id, 'reactions.user': { $ne: me } },
			{ $push: { reactions: { user: me, emoji } } },
			{ new: true }
		);
	}
	if (!message) {
		// A twin request inserted my reaction between the two updates: change that entry instead.
		message = await Message.findOneAndUpdate(
			{ _id: messageId, chat: chat._id, 'reactions.user': me },
			{ $set: { 'reactions.$.emoji': emoji } },
			{ new: true }
		);
	}
	if (!message) throw new HttpError(404, 'Message not found');
	return emitReactions(chat, message);
};

/** Removes my reaction from a message. Removing one that is not there is a no-op, not an error. */
const removeReaction = async ({ messageId, userId }) => {
	const found = await findMessageFor(messageId, userId);
	if (!found) throw new HttpError(404, 'Message not found');
	const { chat } = found;
	const message = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id },
		{ $pull: { reactions: { user: new mongoose.Types.ObjectId(String(userId)) } } },
		{ new: true }
	);
	if (!message) throw new HttpError(404, 'Message not found');
	return emitReactions(chat, message);
};

module.exports = { createMessage, advanceStatus, isOnline, REACTION_EMOJIS, setReaction, removeReaction };
