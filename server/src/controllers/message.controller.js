const mongoose = require('mongoose');
const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');
const { emitToUser } = require('../socket/realtime');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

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

// PUT /api/messages/:messageId/reaction  body: { emoji: string }
// One reaction per user per message: same emoji toggles it off, different emoji replaces it, empty removes it.
const toggleReaction = asyncHandler(async (req, res) => {
	if (!mongoose.isValidObjectId(req.params.messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findById(req.params.messageId);
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(message.chat, req.user._id);

	const rawEmoji = req.body?.emoji;
	if (rawEmoji !== undefined && rawEmoji !== null && typeof rawEmoji !== 'string') {
		throw new HttpError(400, 'Emoji must be a string');
	}
	const emoji = String(rawEmoji || '').trim().slice(0, 16);
	const me = String(req.user._id);
	const existingIndex = message.reactions.findIndex((r) => String(r.user) === me);

	if (!emoji) {
		if (existingIndex !== -1) message.reactions.splice(existingIndex, 1);
	} else if (existingIndex !== -1 && message.reactions[existingIndex].emoji === emoji) {
		message.reactions.splice(existingIndex, 1);
	} else if (existingIndex !== -1) {
		message.reactions[existingIndex].emoji = emoji;
	} else {
		message.reactions.push({ user: req.user._id, emoji });
	}

	await message.save();
	const dto = toMessageDto(message);
	const payload = { chatId: dto.chat, messageId: dto._id, reactions: dto.reactions };
	emitToUser(me, 'message_reaction', payload);
	emitToUser(otherParticipant(chat, me), 'message_reaction', payload);

	res.json({ success: true, message: dto });
});

module.exports = { listMessages, markChatRead, sendAttachments, toggleReaction };
