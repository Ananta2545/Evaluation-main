const mongoose = require('mongoose');
const Message = require('../models/message.model');
const { isId } = require('../utils/chatAccess');
const { toReactionsDto } = require('../utils/messageDto');
const { emitToUser } = require('../socket/realtime');

// Exactly one emoji, including joined ones (👨‍👩‍👧), flags and skin tones. Text and "👍👍" do not match.
const ONE_EMOJI = /^\p{RGI_Emoji}$/v;
const MAX_EMOJI_LENGTH = 16; // the longest standard emoji is 15 UTF-16 units

const isEmoji = (value) => typeof value === 'string' && value.length <= MAX_EMOJI_LENGTH && ONE_EMOJI.test(value);

/**
 * Sets, changes or (emoji = null) removes one person's reaction, then tells both people.
 * The caller must already have checked that `userId` is in `chat`.
 * Returns false when the message is not in this chat.
 */
const setReaction = async ({ chat, userId, messageId, emoji }) => {
	if (!isId(messageId)) return false;
	const user = new mongoose.Types.ObjectId(String(userId));
	const others = { $filter: { input: { $ifNull: ['$reactions', []] }, cond: { $ne: ['$$this.user', user] } } };
	const mine = emoji ? [{ user, emoji: { $literal: emoji } }] : [];

	// One atomic update: two taps (or two tabs) at once can never leave two reactions from the same person
	const message = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id },
		[{ $set: { reactions: { $concatArrays: [others, mine] }, reactionsVersion: { $add: [{ $ifNull: ['$reactionsVersion', 0] }, 1] } } }],
		{ new: true }
	).lean();
	if (!message) return false;

	const event = { chatId: String(chat._id), messageId: String(message._id), ...toReactionsDto(message) };
	chat.participants.forEach((participant) => emitToUser(participant, 'messageReaction', event));
	return true;
};

module.exports = { isEmoji, setReaction };
