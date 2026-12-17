const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const HttpError = require('./httpError');

const isId = (v) => mongoose.isValidObjectId(v) && String(new mongoose.Types.ObjectId(String(v))) === String(v);

// The chat, if `userId` is one of its two people; otherwise null. Every chat and message route/event goes through here.
const findChatFor = async (chatId, userId) => {
	if (!isId(chatId)) return null;
	return Chat.findOne({ _id: chatId, participants: userId });
};

const requireChatFor = async (chatId, userId) => {
	if (!isId(chatId)) throw new HttpError(400, 'Invalid chat id');
	const chat = await findChatFor(chatId, userId);
	if (!chat) throw new HttpError(404, 'Chat not found');
	return chat;
};

const otherParticipant = (chat, userId) => chat.participants.find((p) => String(p) !== String(userId));

const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	const ids = new Set();
	for (const c of chats) {
		const other = otherParticipant(c, userId);
		if (other) ids.add(String(other));
	}
	return [...ids];
};

module.exports = { isId, findChatFor, requireChatFor, otherParticipant, partnerIdsOf };
