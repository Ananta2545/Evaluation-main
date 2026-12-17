const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const Star = require('../models/star.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, findChatFor, requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_FORWARD_TARGETS = 5;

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
	const rows = page.slice(0, limit).reverse();
	// My stars on this page, in one query
	const stars = await Star.find({ user: req.user._id, message: { $in: rows.map((m) => m._id) } }, { message: 1 }).lean();
	const starred = new Set(stars.map((s) => String(s.message)));
	const messages = rows.map((m) => ({ ...toMessageDto(m), starred: starred.has(String(m._id)) }));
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

// POST /api/messages/:messageId/forward { targets: [{ chatId, id }] }
// Sends a copy to each target chat. Everything is checked before anything is sent, so one bad target means no copy goes
// anywhere. Each `id` is made by the sender's app, so a retry with the same ids never sends a copy twice.
const forwardMessage = asyncHandler(async (req, res) => {
	const me = req.user._id;
	if (!isId(req.params.messageId)) throw new HttpError(400, 'Invalid message id');
	const { targets } = req.body;
	if (!Array.isArray(targets) || targets.length < 1 || targets.length > MAX_FORWARD_TARGETS) {
		throw new HttpError(400, `Pick between 1 and ${MAX_FORWARD_TARGETS} chats`);
	}
	const chatIds = targets.map((target) => target?.chatId);
	const ids = targets.map((target) => target?.id);
	// typeof first: a number passes isValidObjectId but is not an id, and would throw instead of answering 400
	const allIds = [...chatIds, ...ids].every((v) => typeof v === 'string' && isId(v));
	if (!allIds || new Set(chatIds).size !== targets.length || new Set(ids).size !== targets.length) {
		throw new HttpError(400, 'Invalid forward targets');
	}

	const source = await Message.findById(req.params.messageId).lean();
	if (!source || !(await findChatFor(source.chat, me))) throw new HttpError(404, 'Message not found');

	// Every target must be one of my chats
	const chats = await Chat.find({ _id: { $in: chatIds }, participants: me });
	if (chats.length !== targets.length) throw new HttpError(404, 'Chat not found');

	// An id that is already saved is only fine as a retry: my message, in that same chat
	const chatOfId = new Map(targets.map((target) => [target.id, target.chatId]));
	const existing = await Message.find({ _id: { $in: ids } }, { sender: 1, chat: 1 }).lean();
	if (existing.some((m) => String(m.sender) !== String(me) || String(m.chat) !== chatOfId.get(String(m._id)))) {
		throw new HttpError(409, 'Message id already used');
	}

	const chatById = new Map(chats.map((c) => [String(c._id), c]));
	const sent = [];
	for (const { chatId, id } of targets) {
		const { dto } = await createMessage({ chat: chatById.get(chatId), senderId: me, id, content: source.content, attachments: source.attachments, forwarded: true });
		sent.push(dto);
	}
	res.status(201).json({ success: true, messages: sent });
});

module.exports = { listMessages, markChatRead, sendAttachments, forwardMessage };
