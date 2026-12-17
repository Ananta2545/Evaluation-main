const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');
const { emitToUser } = require('../socket/realtime');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_FORWARD_TARGETS = 10;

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
	const messages = page.slice(0, limit).reverse().map((m) => toMessageDto(m, req.user._id));
	res.json({ success: true, messages, hasMore });
});

// GET /api/messages/starred?limit=50&before=<messageId>&chatId=<chatId>
// Returns the caller's starred messages, newest first, along with sender and chat partner info.
const listStarredMessages = asyncHandler(async (req, res) => {
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
	const filter = { starredBy: req.user._id };

	if (req.query.chatId) {
		const chat = await requireChatFor(req.query.chatId, req.user._id);
		filter.chat = chat._id;
	}
	if (req.query.before) {
		if (!isId(req.query.before)) throw new HttpError(400, 'Unknown "before" message');
		const cursor = await Message.findOne({ _id: req.query.before, ...filter }, { createdAt: 1 }).lean();
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		filter.$or = [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }];
	}

	const page = await Message.find(filter)
		.sort({ createdAt: -1, _id: -1 })
		.limit(limit + 1)
		.populate('sender', 'name avatarUrl')
		.populate({ path: 'chat', select: 'participants', populate: { path: 'participants', select: 'name avatarUrl' } })
		.lean();

	const hasMore = page.length > limit;
	const viewerId = String(req.user._id);
	const messages = page
		.slice(0, limit)
		.filter((m) => m.chat?.participants?.some((p) => String(p._id) === viewerId))
		.map((m) => {
			const partner = m.chat.participants.find((p) => String(p._id) !== viewerId) || null;
			return {
				...toMessageDto(m, req.user._id),
				senderName: m.sender?.name || 'Deleted user',
				chatPartner: partner ? { _id: String(partner._id), name: partner.name, avatarUrl: partner.avatarUrl || '' } : null,
			};
		});

	res.json({ success: true, messages, hasMore });
});

// PUT /api/messages/:messageId/star { starred?: boolean }
// Stars or unstars a message for the caller only and syncs across the caller's open tabs.
const toggleStarMessage = asyncHandler(async (req, res) => {
	if (!isId(req.params.messageId)) throw new HttpError(400, 'Invalid message id');
	if (req.body?.starred !== undefined && typeof req.body.starred !== 'boolean') {
		throw new HttpError(400, '"starred" must be a boolean');
	}

	const message = await Message.findById(req.params.messageId);
	if (!message) throw new HttpError(404, 'Message not found');
	await requireChatFor(message.chat, req.user._id);

	const alreadyStarred = (message.starredBy || []).some((id) => String(id) === String(req.user._id));
	const nextStarred = typeof req.body?.starred === 'boolean' ? req.body.starred : !alreadyStarred;
	const updateOp = nextStarred ? { $addToSet: { starredBy: req.user._id } } : { $pull: { starredBy: req.user._id } };
	const updated = await Message.findByIdAndUpdate(message._id, updateOp, { new: true }).lean();

	emitToUser(req.user._id, 'message_starred', {
		chatId: String(message.chat),
		messageId: String(message._id),
		starred: nextStarred,
	});

	res.json({ success: true, message: toMessageDto(updated, req.user._id) });
});

// POST /api/messages/:messageId/forward { targetChatIds: string[] }
// Verifies access to the source message and every target chat before creating forwarded copies.
const forwardMessage = asyncHandler(async (req, res) => {
	if (!isId(req.params.messageId)) throw new HttpError(400, 'Invalid message id');
	const rawTargets = req.body?.targetChatIds;
	if (!Array.isArray(rawTargets) || rawTargets.length === 0) {
		throw new HttpError(400, 'Please choose at least one chat to forward to');
	}
	if (!rawTargets.every((id) => typeof id === 'string' && isId(id))) {
		throw new HttpError(400, 'All target chat ids must be valid');
	}

	const uniqueTargetIds = [...new Set(rawTargets)];
	if (uniqueTargetIds.length > MAX_FORWARD_TARGETS) {
		throw new HttpError(400, `You can forward to at most ${MAX_FORWARD_TARGETS} chats at once`);
	}

	const source = await Message.findById(req.params.messageId).lean();
	if (!source) throw new HttpError(404, 'Message not found');
	await requireChatFor(source.chat, req.user._id);

	// Check every target chat before sending anything so a forbidden target rejects the whole request
	const targetChats = await Promise.all(uniqueTargetIds.map((id) => requireChatFor(id, req.user._id)));

	const content = source.content || '';
	const attachments = (source.attachments || []).map(({ url, name, kind, mimetype, size }) => ({
		url,
		name,
		kind,
		mimetype,
		size,
	}));
	if (!content && !attachments.length) throw new HttpError(400, 'Cannot forward an empty message');

	const forwarded = [];
	for (const targetChat of targetChats) {
		const { dto } = await createMessage({
			chat: targetChat,
			senderId: req.user._id,
			content,
			attachments,
			forwarded: true,
		});
		forwarded.push(dto);
	}

	res.status(201).json({ success: true, messages: forwarded });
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

module.exports = { listMessages, listStarredMessages, toggleStarMessage, forwardMessage, markChatRead, sendAttachments };
