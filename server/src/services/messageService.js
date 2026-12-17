const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

// B2 reactions: the six quick picks shown in the toolbar. The full picker may send any
// single emoji, so validation accepts one emoji grapheme (letters/digits rejected with a 400).
const ALLOWED_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const isAllowedReaction = (emoji) => {
	if (typeof emoji !== 'string') return false;
	const value = emoji.trim();
	if (!value || value.length > 32 || [...value].length > 8) return false;
	if (/[A-Za-z0-9]/.test(value)) return false;
	return /\p{Extended_Pictographic}/u.test(value);
};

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

const toReactionPayload = (message) => {
	const dto = toMessageDto(message);
	return { chatId: String(dto.chat), messageId: String(dto._id), reactions: dto.reactions, reactionCounts: dto.reactionCounts };
};

/**
 * Sets (adds or changes) one person's reaction on a message.
 * Single atomic document update, so two concurrent taps can't create two entries for the same person.
 * Broadcasts `message_reaction` with the full reaction list to every participant (all of their apps).
 */
const notifyReaction = async ({ chat, chatId, payload }) => {
	let participants = chat?.participants;
	if (!participants) {
		const found = await Chat.findById(chatId, { participants: 1 }).lean();
		participants = found?.participants || [];
	}
	for (const p of participants) emitToUser(String(p?._id || p), 'message_reaction', payload);
};

const setReaction = async ({ message, chat, userId, emoji }) => {
	const userObjectId = new mongoose.Types.ObjectId(String(userId));
	await Message.updateOne({ _id: message._id }, [
		{
			$set: {
				reactions: {
					$let: {
						vars: { current: { $ifNull: ['$reactions', []] } },
						in: {
							$cond: {
								if: { $in: [userObjectId, '$$current.user'] },
								then: {
									$map: {
										input: '$$current',
										as: 'r',
										in: {
											$cond: {
												if: { $eq: ['$$r.user', userObjectId] },
												then: { user: '$$r.user', emoji },
												else: '$$r',
											},
										},
									},
								},
								else: { $concatArrays: ['$$current', [{ user: userObjectId, emoji }]] },
							},
						},
					},
				},
			},
		},
	]);
	const updated = await Message.findById(message._id).lean();
	const dto = toMessageDto(updated);
	const payload = toReactionPayload(updated);
	await notifyReaction({ chat, chatId: updated.chat, payload });
	return { dto, payload };
};

/** Removes one person's reaction (no-op when they had none). Broadcasts the updated list. */
const removeReaction = async ({ message, chat, userId }) => {
	await Message.updateOne({ _id: message._id }, { $pull: { reactions: { user: new mongoose.Types.ObjectId(String(userId)) } } });
	const updated = await Message.findById(message._id).lean();
	const dto = toMessageDto(updated);
	const payload = toReactionPayload(updated);
	await notifyReaction({ chat, chatId: updated.chat, payload });
	return { dto, payload };
};

module.exports = { createMessage, advanceStatus, isOnline, setReaction, removeReaction, ALLOWED_REACTIONS, isAllowedReaction };
