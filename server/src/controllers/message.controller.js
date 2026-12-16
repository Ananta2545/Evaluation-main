const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { uploadToCloudinary, destroyFromCloudinary } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_CONTENT_LENGTH = 4000;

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
	const files = req.files || [];
	const chat = await requireChatFor(req.body.chatId, req.user._id);
	if (!files.length) throw new HttpError(400, 'Please choose at least one file');
	const content = String(req.body.content || '').trim();
	if (content.length > MAX_CONTENT_LENGTH) {
		throw new HttpError(400, `Caption is too long (max ${MAX_CONTENT_LENGTH} characters)`);
	}

	const uploaded = [];
	try {
		const results = await Promise.all(
			files.map(async (file) => {
				const asset = await uploadToCloudinary(file);
				uploaded.push(asset);
				return asset;
			})
		);
		const attachments = results.map(({ url, name, kind, mimetype, size }) => ({
			url,
			name,
			kind,
			mimetype,
			size,
		}));
		const { dto } = await createMessage({
			chat,
			senderId: req.user._id,
			id: req.body.id,
			content,
			attachments,
		});
		res.status(201).json({ success: true, message: dto });
	} catch (err) {
		await Promise.all(uploaded.map((asset) => destroyFromCloudinary(asset.publicId, asset.resourceType)));
		if (err instanceof HttpError) throw err;
		console.error('[upload] Cloudinary upload failed:', err.message);
		throw new HttpError(502, 'Could not upload attachment(s), please try again');
	}
});

module.exports = { listMessages, markChatRead, sendAttachments };
