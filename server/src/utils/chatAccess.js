const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const HttpError = require('./httpError');

const isId = (v) => mongoose.isValidObjectId(v) && String(new mongoose.Types.ObjectId(String(v))) === String(v);

// The chat, if `userId` is one of its people; otherwise null. Every chat and message route/event goes through here.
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

const isAdmin = (chat, userId) => (chat.admins || []).some((a) => String(a) === String(userId));

// A group that `userId` belongs to; with `admin: true` they must also be one of its admins
const requireGroupFor = async (chatId, userId, { admin = false } = {}) => {
	const chat = await requireChatFor(chatId, userId);
	if (!chat.isGroup) throw new HttpError(400, 'This is not a group chat');
	if (admin && !isAdmin(chat, userId)) throw new HttpError(403, 'Only group admins can do that');
	return chat;
};

// A participant's id as a string, whether `participants` holds ids or populated users
const idOf = (participant) => String(participant?._id ?? participant);

// Everyone in the chat except `userId`: the receiver of a one-to-one chat, the other members of a group
const othersOf = (chat, userId) => chat.participants.map(idOf).filter((p) => p !== String(userId));

module.exports = { isId, idOf, findChatFor, requireChatFor, requireGroupFor, isAdmin, othersOf };
