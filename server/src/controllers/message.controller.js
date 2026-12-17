const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus, editMessage, deleteMessage, reactToMessage } = require('../services/messageService');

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

// GET /api/messages/:chatId/search?q=hello&page=1
// Full-text search inside a chat. Returns matching messages with the matched page number for pagination.
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const q = String(req.query.q || '').trim();
	if (!q) return res.json({ success: true, messages: [], total: 0 });

	const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
	const limit = 20;
	const skip = (page - 1) * limit;

	// $text uses the compound text index we added on { chat, content }
	const filter = { chat: chat._id, $text: { $search: q } };
	const [messages, total] = await Promise.all([
		Message.find(filter, { score: { $meta: 'textScore' } })
			.sort({ score: { $meta: 'textScore' }, createdAt: -1 })
			.skip(skip)
			.limit(limit)
			.lean(),
		Message.countDocuments(filter),
	]);

	res.json({ success: true, messages: messages.map(toMessageDto), total, page, pages: Math.ceil(total / limit) });
});

// PATCH /api/messages/:messageId — B4: edit message text (sender only, within 15 min)
const editMessageHandler = asyncHandler(async (req, res) => {
	const content = String(req.body.content || '').trim();
	if (!content) throw new HttpError(400, 'Content is required');

	// We need the chat to verify the user is a participant and to get the partner for the socket event
	const message = await Message.findById(req.params.messageId).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(String(message.chat), req.user._id);

	const dto = await editMessage({ messageId: req.params.messageId, senderId: req.user._id, content, chat });
	res.json({ success: true, message: dto });
});

// DELETE /api/messages/:messageId?forEveryone=true — B3: delete a message
const deleteMessageHandler = asyncHandler(async (req, res) => {
	const forEveryone = req.query.forEveryone === 'true';
	const message = await Message.findById(req.params.messageId).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(String(message.chat), req.user._id);

	await deleteMessage({ messageId: req.params.messageId, senderId: req.user._id, chat, forEveryone });
	res.json({ success: true });
});

// POST /api/messages/:messageId/reaction — B2: add/change/remove a reaction
const reactToMessageHandler = asyncHandler(async (req, res) => {
	const emoji = String(req.body.emoji || '').trim();
	if (!emoji) throw new HttpError(400, 'Emoji is required');

	const message = await Message.findById(req.params.messageId).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(String(message.chat), req.user._id);

	const dto = await reactToMessage({ messageId: req.params.messageId, userId: req.user._id, emoji, chat });
	res.json({ success: true, message: dto });
});

module.exports = { listMessages, markChatRead, sendAttachments, searchMessages, editMessageHandler, deleteMessageHandler, reactToMessageHandler };
