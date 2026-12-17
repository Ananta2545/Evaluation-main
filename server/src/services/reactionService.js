const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { findChatFor, isId } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');

// The only emojis a reaction may be. A fixed set keeps the payload small and
// stops the field being used to store arbitrary text.
const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

/**
 * Set, change or remove (emoji = null) my reaction on a message.
 * Rules: I must be one of the chat's two people, the message must belong to
 * that chat, and I get exactly one reaction per message. Both people's apps
 * hear about it live via `messageReaction`.
 */
const setReaction = async ({ chatId, messageId, userId, emoji }) => {
	if (emoji !== null && !REACTION_EMOJIS.includes(emoji)) throw new HttpError(400, 'Unsupported reaction');
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const chat = await findChatFor(chatId, userId);
	if (!chat) throw new HttpError(404, 'Chat not found');
	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new HttpError(404, 'Message not found');

	message.reactions = message.reactions.filter((r) => String(r.user) !== String(userId));
	if (emoji) message.reactions.push({ user: userId, emoji });
	await message.save();

	const reactions = message.reactions.map((r) => ({ user: String(r.user), emoji: r.emoji }));
	const payload = { chatId: String(chat._id), messageId: String(message._id), reactions };
	chat.participants.forEach((p) => emitToUser(p, 'messageReaction', payload));
	return payload;
};

module.exports = { setReaction, REACTION_EMOJIS };
