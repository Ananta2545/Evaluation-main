const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const Star = require('../models/star.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, findChatFor } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');
const { toMessageDto } = require('../utils/messageDto');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// The message, if it is in one of my chats. "Not in my chat" gets the same 404 as "does not exist",
// so nobody can find out which message ids exist.
const messageInMyChat = async (messageId, userId) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findById(messageId, { chat: 1 }).lean();
	if (!message || !(await findChatFor(message.chat, userId))) throw new HttpError(404, 'Message not found');
	return message;
};

// Answers and tells my other open apps, so the star shows up everywhere I am logged in
const sendStarred = (res, userId, message, starred) => {
	const payload = { messageId: String(message._id), chatId: String(message.chat), starred };
	emitToUser(userId, 'message_starred', payload);
	res.json({ success: true, ...payload });
};

// PUT /api/messages/:messageId/star: starring twice keeps one star
const starMessage = asyncHandler(async (req, res) => {
	const message = await messageInMyChat(req.params.messageId, req.user._id);
	try {
		await Star.updateOne({ user: req.user._id, message: message._id }, { $setOnInsert: { chat: message.chat } }, { upsert: true });
	} catch (err) {
		if (err.code !== 11000) throw err; // two requests at once: the other one created it
	}
	sendStarred(res, req.user._id, message, true);
});

// DELETE /api/messages/:messageId/star: unstarring something that is not starred is fine
const unstarMessage = asyncHandler(async (req, res) => {
	const message = await messageInMyChat(req.params.messageId, req.user._id);
	await Star.deleteOne({ user: req.user._id, message: message._id });
	sendStarred(res, req.user._id, message, false);
});

// GET /api/messages/starred?limit=50&before=<starredAt>&beforeId=<starId>
// My stars, newest first, only from chats I am still in. The cursor is the last item's time and id, not a lookup of that
// star, so it keeps working after the star was removed.
const listStarred = asyncHandler(async (req, res) => {
	const me = req.user._id;
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
	const filter = { user: me, chat: { $in: await Chat.distinct('_id', { participants: me }) } };
	const { before, beforeId } = req.query;
	if (before || beforeId) {
		const at = new Date(before);
		if (!before || !isId(beforeId) || Number.isNaN(at.getTime())) throw new HttpError(400, 'Invalid cursor');
		filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: beforeId } }];
	}
	const page = await Star.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	const stars = page.slice(0, limit);

	const [messages, chats] = await Promise.all([
		Message.find({ _id: { $in: stars.map((s) => s.message) } }).lean(),
		Chat.find({ _id: { $in: stars.map((s) => s.chat) } }).populate('participants', 'name avatarUrl').lean(),
	]);
	const messageBy = new Map(messages.map((m) => [String(m._id), m]));
	const chatBy = new Map(chats.map((c) => [String(c._id), c]));

	const items = stars
		.filter((s) => messageBy.has(String(s.message)))
		.map((s) => {
			const chat = chatBy.get(String(s.chat));
			const partner = chat.participants.find((p) => String(p._id) !== String(me));
			return {
				starId: String(s._id),
				starredAt: s.createdAt,
				message: { ...toMessageDto(messageBy.get(String(s.message))), starred: true },
				chat: { _id: String(chat._id), partner: partner ? { _id: String(partner._id), name: partner.name, avatarUrl: partner.avatarUrl } : null },
			};
		});
	res.json({ success: true, items, hasMore: page.length > limit });
});

module.exports = { starMessage, unstarMessage, listStarred };
