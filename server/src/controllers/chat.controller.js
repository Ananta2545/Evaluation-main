const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor } = require('../utils/chatAccess');
const { requireKeys } = require('../utils/keyAccess');
const { MEMBER_FIELDS, toChatDto } = require('../utils/chatDto');

// POST /api/chats { userId }: opens the chat with that person, creating it the first time
const accessChat = asyncHandler(async (req, res) => {
	const { userId } = req.body;
	if (!isId(userId)) throw new HttpError(400, 'A valid user id is required');
	if (String(userId) === String(req.user._id)) throw new HttpError(400, "You can't chat with yourself");
	await requireKeys([req.user._id, userId]);

	const pairKey = Chat.makePairKey(req.user._id, userId);
	let created = false;
	let chat = await Chat.findOne({ pairKey });
	if (!chat) {
		try {
			chat = await Chat.create({ participants: [req.user._id, userId], pairKey });
			created = true;
		} catch (err) {
			if (err.code !== 11000) throw err; // both people pressed "new chat" at once: use the one that won
			chat = await Chat.findOne({ pairKey });
		}
	}
	await chat.populate('participants', MEMBER_FIELDS);
	res.status(created ? 201 : 200).json({ success: true, chat: toChatDto(chat, req.user._id) });
});

// GET /api/chats: my chats, newest activity first, each with its last message and how many messages I haven't read
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', MEMBER_FIELDS);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const directIds = chats.filter((c) => !c.isGroup).map((c) => c._id);
	const groupIds = chats.filter((c) => c.isGroup).map((c) => c._id);
	const [latest, unread] = await Promise.all([
		Message.aggregate([
			// in a group only what I was part of: my own messages and the ones sent to me
			{ $match: { chat: { $in: chatIds }, $or: [{ chat: { $in: directIds } }, { sender: me }, { recipients: me }] } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					enc: { $first: '$enc' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					messageId: { $first: '$_id' },
					senderId: { $first: '$sender' },
					type: { $first: '$type' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
				},
			},
		]),
		Message.aggregate([
			// unread: text from other people that I haven't read. One-to-one: the message's status; group: my own tick.
			{
				$match: {
					chat: { $in: chatIds },
					sender: { $ne: me },
					type: 'text',
					$or: [
						{ chat: { $in: directIds }, status: { $ne: 'read' } },
						{ chat: { $in: groupIds }, recipients: me, readBy: { $ne: me } },
					],
				},
			},
			{ $group: { _id: '$chat', count: { $sum: 1 } } },
		]),
	]);
	const latestBy = new Map(latest.map((m) => [String(m._id), m]));
	const unreadBy = new Map(unread.map((u) => [String(u._id), u.count]));

	res.json({
		success: true,
		chats: chats.map((chat) => {
			const last = latestBy.get(String(chat._id));
			return toChatDto(chat, me, {
				lastMessage: last
					? { _id: String(last.messageId), type: last.type, content: last.content, enc: last.enc || null, hasAttachments: last.hasAttachments, senderId: String(last.senderId), status: last.status, createdAt: last.createdAt }
					: null,
				unreadCount: unreadBy.get(String(chat._id)) || 0,
			});
		}),
	});
});

// GET /api/chats/:chatId
const getChat = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await chat.populate('participants', MEMBER_FIELDS);
	res.json({ success: true, chat: toChatDto(chat, req.user._id) });
});

module.exports = { accessChat, listChats, getChat };
