const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const HttpError = require('./httpError');

const isId = (v) => mongoose.isValidObjectId(v) && String(new mongoose.Types.ObjectId(String(v))) === String(v);

// The chat, if `userId` is one of its participants; otherwise null. Every chat and message route/event goes through here.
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

const idOf = (p) => String(p?._id || p);

const otherParticipant = (chat, userId) => chat.participants.find((p) => idOf(p) !== String(userId));

const otherParticipants = (chat, userId) => chat.participants.filter((p) => idOf(p) !== String(userId));

const isGroupAdmin = (chat, userId) => Boolean(chat.isGroup && (chat.admins || []).some((a) => idOf(a) === String(userId)));

const requireGroupAdmin = async (chatId, userId) => {
	const chat = await requireChatFor(chatId, userId);
	if (!chat.isGroup) throw new HttpError(400, 'Not a group chat');
	if (!isGroupAdmin(chat, userId)) throw new HttpError(403, 'Only group admins can do this');
	return chat;
};

module.exports = { isId, findChatFor, requireChatFor, otherParticipant, otherParticipants, isGroupAdmin, requireGroupAdmin };
