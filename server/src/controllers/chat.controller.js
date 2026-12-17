const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { isOnline, getOnlineUserIds } = require('../socket/realtime');

const partnerFields = 'name avatarUrl about lastSeenAt';

const findPartner = (chat, viewerId) => chat.participants.find((p) => String(p._id) !== String(viewerId));

const withPartner = (chat, viewerId, online = false, extra = {}) => {
	const partner = findPartner(chat, viewerId);
	return {
		_id: String(chat._id),
		partner: partner ? { ...partner.toJSON(), online } : null,
		lastActivityAt: chat.lastActivityAt,
		createdAt: chat.createdAt,
		...extra,
	};
};

// POST /api/chats { userId }: opens the chat with that person, creating it the first time
const accessChat = asyncHandler(async (req, res) => {
	const { userId } = req.body;
	if (!isId(userId)) throw new HttpError(400, 'A valid user id is required');
	if (String(userId) === String(req.user._id)) throw new HttpError(400, "You can't chat with yourself");
	if (!(await User.exists({ _id: userId }))) throw new HttpError(404, 'User not found');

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
	await chat.populate('participants', partnerFields);
	const partner = findPartner(chat, req.user._id);
	const online = partner ? await isOnline(partner._id) : false;
	res.status(created ? 201 : 200).json({ success: true, chat: withPartner(chat, req.user._id, online) });
});

// GET /api/chats: my chats, newest activity first, each with its last message and how many messages I haven't read
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', partnerFields);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const partnerIds = chats.map((c) => findPartner(c, me)?._id).filter(Boolean);
	const [latest, unread, onlineSet] = await Promise.all([
		Message.aggregate([
			{ $match: { chat: { $in: chatIds } } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					messageId: { $first: '$_id' },
				senderId: { $first: '$sender' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
				},
			},
		]),
		Message.aggregate([
			{ $match: { chat: { $in: chatIds }, sender: { $ne: me }, status: { $ne: 'read' } } },
			{ $group: { _id: '$chat', count: { $sum: 1 } } },
		]),
		getOnlineUserIds(partnerIds),
	]);
	const latestBy = new Map(latest.map((m) => [String(m._id), m]));
	const unreadBy = new Map(unread.map((u) => [String(u._id), u.count]));

	res.json({
		success: true,
		chats: chats.map((chat) => {
			const last = latestBy.get(String(chat._id));
			const partner = findPartner(chat, me);
			const online = partner ? onlineSet.has(String(partner._id)) : false;
			return withPartner(chat, me, online, {
				lastMessage: last
					? { _id: String(last.messageId), content: last.content, hasAttachments: last.hasAttachments, senderId: String(last.senderId), status: last.status, createdAt: last.createdAt }
					: null,
				unreadCount: unreadBy.get(String(chat._id)) || 0,
			});
		}),
	});
});

// GET /api/chats/:chatId
const getChat = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await chat.populate('participants', partnerFields);
	const partner = findPartner(chat, req.user._id);
	const online = partner ? await isOnline(partner._id) : false;
	res.json({ success: true, chat: withPartner(chat, req.user._id, online) });
});

module.exports = { accessChat, listChats, getChat, otherParticipant };
