const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { isOnline } = require('../socket/realtime');
const { DELETED_PREVIEW } = require('../utils/messageDto');
const { emitToUser } = require('../socket/realtime');

const partnerFields = 'name avatarUrl about lastSeenAt';

const settingsFor = (chat, viewerId) => {
	const settings = chat.settings?.get?.(String(viewerId)) || chat.settings?.[String(viewerId)] || {};
	return { pinned: !!settings.pinned, muted: !!settings.muted, archived: !!settings.archived };
};

const withPartner = (chat, viewerId, extra = {}) => {
	const partner = chat.participants.find((p) => String(p._id) !== String(viewerId));
	return {
		_id: String(chat._id),
		partner: partner ? { ...partner.toJSON(), online: isOnline(partner._id) } : null,
		lastActivityAt: chat.lastActivityAt,
		createdAt: chat.createdAt,
		settings: settingsFor(chat, viewerId),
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
	res.status(created ? 201 : 200).json({ success: true, chat: withPartner(chat, req.user._id) });
});

// GET /api/chats: my chats, newest activity first, each with its last message and how many messages I haven't read
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', partnerFields);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const [latest, unread] = await Promise.all([
		Message.aggregate([
			{ $match: { chat: { $in: chatIds } } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					// Globally deleted, or deleted for me: this person sees the deleted preview.
					deleted: { $first: { $or: [{ $eq: ['$isDeleted', true] }, { $in: [me, { $ifNull: ['$deletedFor', []] }] }] } },
					messageId: { $first: '$_id' },
					senderId: { $first: '$sender' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
				},
			},
			{
				$addFields: {
					content: { $cond: ['$deleted', DELETED_PREVIEW, '$content'] },
					hasAttachments: { $cond: ['$deleted', false, '$hasAttachments'] },
				},
			},
		]),
		Message.aggregate([
			{
				$match: {
					chat: { $in: chatIds },
					sender: { $ne: me },
					status: { $ne: 'read' },
					isDeleted: { $ne: true },
					deletedFor: { $ne: me },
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
			return withPartner(chat, me, {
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
	res.json({ success: true, chat: withPartner(chat, req.user._id) });
});

// PATCH /api/chats/:chatId/settings: update only the authenticated participant's preferences.
const updateChatSettings = asyncHandler(async (req, res) => {
	const allowed = ['pinned', 'muted', 'archived'];
	const entries = Object.entries(req.body || {});
	if (!entries.length || entries.some(([key, value]) => !allowed.includes(key) || typeof value !== 'boolean'))
		throw new HttpError(400, 'Provide one or more boolean chat settings');

	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const userKey = String(req.user._id);
	const updates = Object.fromEntries(entries.map(([key, value]) => [`settings.${userKey}.${key}`, value]));
	await Chat.updateOne({ _id: chat._id, participants: req.user._id }, { $set: updates });
	const updated = await Chat.findById(chat._id).select('settings');
	const settings = settingsFor(updated, req.user._id);
	emitToUser(req.user._id, 'chatSettingsUpdated', { chatId: String(chat._id), settings });
	res.json({ success: true, chatId: String(chat._id), settings });
});

module.exports = { accessChat, listChats, getChat, updateChatSettings, otherParticipant };
