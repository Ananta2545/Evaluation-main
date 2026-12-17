const mongoose = require('mongoose');
const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const SEARCH_DEFAULT_LIMIT = 20;
const SEARCH_MAX_LIMIT = 50;

// GET /api/messages/:chatId/search?q=...&limit=20&skip=0
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
	if (!query || query.length > 100) throw new HttpError(400, 'Search query must be between 1 and 100 characters');
	const rawLimit = req.query.limit === undefined ? SEARCH_DEFAULT_LIMIT : Number(req.query.limit);
	const rawSkip = req.query.skip === undefined ? 0 : Number(req.query.skip);
	if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > SEARCH_MAX_LIMIT) throw new HttpError(400, 'Invalid search limit');
	if (!Number.isInteger(rawSkip) || rawSkip < 0) throw new HttpError(400, 'Invalid search offset');
	const filter = { chat: chat._id, $text: { $search: query } };
	const [messages, total] = await Promise.all([
		Message.find(filter).sort({ createdAt: 1, _id: 1 }).skip(rawSkip).limit(rawLimit).lean(),
		Message.countDocuments(filter),
	]);
	res.json({ success: true, messages: messages.map(toMessageDto), total, hasMore: rawSkip + messages.length < total });
});

// GET /api/messages/:chatId/context/:messageId: a bounded oldest-first window around one result
const getMessageContext = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	if (!mongoose.isValidObjectId(req.params.messageId)) throw new HttpError(400, 'Invalid message id');
	const target = await Message.findOne({ _id: req.params.messageId, chat: chat._id }).lean();
	if (!target) throw new HttpError(404, 'Message not found');
	const limit = 25;
	const before = await Message.find({ chat: chat._id, $or: [{ createdAt: { $lt: target.createdAt } }, { createdAt: target.createdAt, _id: { $lt: target._id } }] })
		.sort({ createdAt: -1, _id: -1 }).limit(Math.floor(limit / 2)).lean();
	const after = await Message.find({ chat: chat._id, $or: [{ createdAt: { $gt: target.createdAt } }, { createdAt: target.createdAt, _id: { $gt: target._id } }] })
		.sort({ createdAt: 1, _id: 1 }).limit(Math.ceil(limit / 2)).lean();
	res.json({ success: true, messages: [...before.reverse(), target, ...after].map(toMessageDto) });
});

// GET /api/messages/:chatId?limit=50&before=<messageId>
// Returns one page of messages, oldest first. `before` is the id of the oldest message you already have: pass it to get
// the page before that one. `hasMore` says if there are older messages still.
const listMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);

	const filter = { chat: chat._id };
	if (req.query.before) {
		const cursor = await Message.findOne({ _id: req.query.before, chat: chat._id }, { createdAt: 1 }).lean();
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		filter.$or = [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }];
	}
	const page = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	const hasMore = page.length > limit;
	const messages = page.slice(0, limit).reverse().map(toMessageDto);
	res.json({ success: true, messages, hasMore });
});

// PUT /api/messages/read/:chatId: I opened the chat, so everything the other person sent is read
const markChatRead = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const updated = await advanceStatus({ chatId: chat._id, receiverId: req.user._id, status: 'read' });
	res.json({ success: true, updated: updated.length });
});

// POST /api/messages/attachments (multipart: chatId, content?, id?, files[])
const sendAttachments = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.body.chatId, req.user._id);
	const files = req.files || [];
	if (!files.length) throw new HttpError(400, 'Please choose at least one file');
	const attachments = files.map((f) => ({
		url: `/uploads/${f.filename}`,
		name: f.originalname,
		kind: kindOfMime(f.mimetype),
		mimetype: f.mimetype,
		size: f.size,
	}));
	const { dto } = await createMessage({
		chat,
		senderId: req.user._id,
		id: req.body.id,
		content: String(req.body.content || '').trim().slice(0, 4000),
		attachments,
	});
	res.status(201).json({ success: true, message: dto });
});

module.exports = { listMessages, searchMessages, getMessageContext, markChatRead, sendAttachments };
