const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_LENGTH = 4000;
const EDIT_WINDOW_MS = 15 * 60 * 1000;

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

// PATCH /api/messages/:messageId { content }: the sender changes the text, within 15 minutes of sending
const editMessage = asyncHandler(async (req, res) => {
	const { messageId } = req.params;
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findById(messageId);
	if (!message) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(String(message.chat), req.user._id);
	if (String(message.sender) !== String(req.user._id)) throw new HttpError(403, 'You can only edit your own messages');
	if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) throw new HttpError(403, 'Messages can only be edited for 15 minutes');

	const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
	if (!content) throw new HttpError(400, 'Message cannot be empty');
	if (content.length > MAX_LENGTH) throw new HttpError(400, `Message cannot be longer than ${MAX_LENGTH} characters`);
	if (!message.content) throw new HttpError(400, 'Only text messages can be edited');

	if (content !== message.content) {
		message.content = content;
		message.editedAt = new Date();
		await message.save();
	}
	const dto = toMessageDto(message);
	// both people's rooms: the other person, and my other open tabs
	emitToUser(req.user._id, 'messageEdited', dto);
	emitToUser(otherParticipant(chat, req.user._id), 'messageEdited', dto);
	res.json({ success: true, message: dto });
});

module.exports = { listMessages, markChatRead, sendAttachments, editMessage };
