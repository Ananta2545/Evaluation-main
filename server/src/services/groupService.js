const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const { MEMBER_FIELDS, toChatDto } = require('../utils/chatDto');
const { emitToUser } = require('../socket/realtime');
const { createMessage } = require('./messageService');

/** { id: name } for these people, to write "Ann added Bob" */
const namesOf = async (ids) => {
	const users = await User.find({ _id: { $in: ids } }, { name: 1 }).lean();
	return Object.fromEntries(users.map((u) => [String(u._id), u.name]));
};

/** Tells every current member that the group changed (name, members, admins): they update their chat list */
const broadcastChat = async (chat) => {
	await chat.populate('participants', MEMBER_FIELDS);
	for (const member of chat.participants) emitToUser(member._id, 'chatUpdated', toChatDto(chat, member._id));
};

/** Writes a notice into the chat ("Ann added Bob") that everyone in it sees live. `actorId` is shown as its sender. */
const announce = async (chat, actorId, content) => {
	await createMessage({ chat, senderId: actorId, content, type: 'system' });
};

/** Someone is no longer in the group: they are told to close it, and the others' ticks no longer wait for them */
const notifyRemoved = (userId, chat) => emitToUser(userId, 'removedFromChat', { chatId: String(chat._id) });

const deleteGroup = async (chat) => {
	await Message.deleteMany({ chat: chat._id });
	await Chat.deleteOne({ _id: chat._id });
};

module.exports = { namesOf, broadcastChat, announce, notifyRemoved, deleteGroup };
