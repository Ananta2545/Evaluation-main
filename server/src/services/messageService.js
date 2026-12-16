const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const ALLOWED_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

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
 * Toggles, replaces, or removes a user's emoji reaction on a message (one reaction per user per message).
 * Emits `messageReaction` to both participants so all open tabs stay in sync.
 */
const toggleReaction = async ({ chat, messageId, userId, emoji }) => {
	const cleanEmoji = String(emoji ?? '').trim();
	if (!ALLOWED_REACTION_EMOJIS.includes(cleanEmoji)) throw new Error('Unsupported reaction emoji');
	if (!mongoose.isValidObjectId(messageId)) throw new Error('Invalid message id');

	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new Error('Message not found');

	const uid = String(userId);
	const existing = (message.reactions || []).find((r) => String(r.user) === uid);
	const others = (message.reactions || []).filter((r) => String(r.user) !== uid);

	message.reactions = existing?.emoji === cleanEmoji ? others : [...others, { user: userId, emoji: cleanEmoji }];
	await message.save();

	const { reactions } = toMessageDto(message);
	const payload = { chatId: String(chat._id), messageId: String(message._id), reactions };
	emitToUser(uid, 'messageReaction', payload);
	emitToUser(otherParticipant(chat, uid), 'messageReaction', payload);
	return reactions;
};

module.exports = { createMessage, advanceStatus, toggleReaction, ALLOWED_REACTION_EMOJIS, isOnline };
