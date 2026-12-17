const fs = require('fs');
const path = require('path');
const Message = require('../models/message.model');
const Chat = require('../models/chat.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime, UPLOAD_DIR } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');
const { emitToUser } = require('../socket/realtime');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_EVERYONE_WINDOW_MS = 60 * 60 * 1000; // documented: 1 hour

const visibleFilter = (chatId, userId) => ({ chat: chatId, deletedFor: { $ne: userId } });

const populateReply = (q) => q.populate({ path: 'replyTo', select: '_id sender content attachments deletedForEveryone' });

const removeAttachmentFiles = (attachments = []) => {
	for (const a of attachments) {
		const url = String(a?.url || '');
		if (!url.startsWith('/uploads/')) continue;
		const name = path.basename(url);
		const full = path.join(UPLOAD_DIR, name);
		fs.promises.unlink(full).catch(() => {});
	}
};

const emitToChatParticipants = (chat, event, payload) => {
	for (const p of chat.participants) emitToUser(p, event, payload);
};

// GET /api/messages/:chatId?limit=50&before=<messageId>
// Returns one page of messages, oldest first. `before` is the id of the oldest message you already have: pass it to get
// the page before that one. `hasMore` says if there are older messages still.
const listMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);

	const filter = visibleFilter(chat._id, req.user._id);
	if (req.query.before) {
		const cursor = await Message.findOne({ _id: req.query.before, chat: chat._id }, { createdAt: 1 }).lean();
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		filter.$or = [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }];
	}
	const page = await populateReply(Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1)).lean();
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
		replyTo: req.body.replyTo || null,
	});
	res.status(201).json({ success: true, message: dto });
});

// GET /api/messages/:chatId/search?q=...&limit=50
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const q = String(req.query.q || '').trim().slice(0, 200);
	if (!q) return res.json({ success: true, messages: [], hasMore: false });
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), MAX_LIMIT);
	const before = req.query.before;
	const filter = {
		chat: chat._id,
		deletedFor: { $ne: req.user._id },
		deletedForEveryone: false,
		content: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
	};
	if (before) {
		const cursor = await Message.findOne({ _id: before, chat: chat._id }, { createdAt: 1 }).lean();
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		filter.$or = [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }];
	}
	const page = await populateReply(Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1)).lean();
	const hasMore = page.length > limit;
	const messages = page.slice(0, limit).reverse().map(toMessageDto);
	res.json({ success: true, messages, hasMore });
});

const requireOwnedMessage = async (messageId, userId) => {
	const msg = await Message.findById(messageId);
	if (!msg) throw new HttpError(404, 'Message not found');
	const chat = await requireChatFor(msg.chat, userId);
	return { msg, chat };
};

// PATCH /api/messages/:messageId { content }
const editMessage = asyncHandler(async (req, res) => {
	const { msg, chat } = await requireOwnedMessage(req.params.messageId, req.user._id);
	if (String(msg.sender) !== String(req.user._id)) throw new HttpError(403, 'You can only edit your own messages');
	if (msg.deletedForEveryone) throw new HttpError(400, 'Cannot edit a deleted message');
	const age = Date.now() - new Date(msg.createdAt).getTime();
	if (age > EDIT_WINDOW_MS) throw new HttpError(400, 'Messages can only be edited within 15 minutes');
	const content = String(req.body.content ?? '').trim();
	if (!content) throw new HttpError(400, 'Message cannot be empty');
	if (content.length > 4000) throw new HttpError(400, 'Message is too long (max 4000 characters)');
	msg.content = content;
	msg.editedAt = new Date();
	await msg.save();
	await msg.populate({ path: 'replyTo', select: '_id sender content attachments deletedForEveryone' });
	const dto = toMessageDto(msg);
	emitToChatParticipants(chat, 'messageEdited', { chatId: String(chat._id), message: dto });
	// update chat list preview for everyone (simple approach: emit last-message refresh hint)
	res.json({ success: true, message: dto });
});

// POST /api/messages/:messageId/delete { scope: 'me' | 'everyone' }
const deleteMessage = asyncHandler(async (req, res) => {
	const { msg, chat } = await requireOwnedMessage(req.params.messageId, req.user._id);
	const scope = req.body.scope === 'everyone' ? 'everyone' : 'me';
	if (scope === 'everyone') {
		if (String(msg.sender) !== String(req.user._id)) throw new HttpError(403, 'Only the sender can delete for everyone');
		if (msg.deletedForEveryone) return res.json({ success: true, scope });
		const age = Date.now() - new Date(msg.createdAt).getTime();
		if (age > DELETE_EVERYONE_WINDOW_MS) throw new HttpError(400, 'Messages can only be deleted for everyone within 1 hour');
		removeAttachmentFiles(msg.attachments);
		msg.deletedForEveryone = true;
		msg.content = '';
		msg.attachments = [];
		msg.reactions = [];
		msg.editedAt = null;
		await msg.save();
		emitToChatParticipants(chat, 'messageDeleted', { chatId: String(chat._id), messageId: String(msg._id), scope: 'everyone' });
	} else {
		if (!msg.deletedFor.some((id) => String(id) === String(req.user._id))) {
			msg.deletedFor.push(req.user._id);
			await msg.save();
		}
		emitToUser(req.user._id, 'messageDeleted', { chatId: String(chat._id), messageId: String(msg._id), scope: 'me' });
	}
	res.json({ success: true, scope });
});

// POST /api/messages/:messageId/react { emoji }  (empty emoji removes reaction)
const reactToMessage = asyncHandler(async (req, res) => {
	const { msg, chat } = await requireOwnedMessage(req.params.messageId, req.user._id);
	if (msg.deletedForEveryone) throw new HttpError(400, 'Cannot react to a deleted message');
	const emoji = String(req.body.emoji || '').trim().slice(0, 16);
	const uid = String(req.user._id);
	msg.reactions = (msg.reactions || []).filter((r) => String(r.user) !== uid);
	if (emoji) msg.reactions.push({ user: req.user._id, emoji });
	await msg.save();
	const payload = { chatId: String(chat._id), messageId: String(msg._id), reactions: msg.reactions.map((r) => ({ user: String(r.user), emoji: r.emoji })) };
	emitToChatParticipants(chat, 'messageReaction', payload);
	res.json({ success: true, ...payload });
});

// GET /api/messages/:chatId/around/:messageId
const aroundMessage = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const target = await Message.findOne({ _id: req.params.messageId, chat: chat._id }).lean();
	if (!target) throw new HttpError(404, 'Message not found');
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 10), MAX_LIMIT);
	const half = Math.floor(limit / 2);
	const filter = visibleFilter(chat._id, req.user._id);
	const [before, after] = await Promise.all([
		populateReply(Message.find({ ...filter, $or: [{ createdAt: { $lt: target.createdAt } }, { createdAt: target.createdAt, _id: { $lt: target._id } }] }).sort({ createdAt: -1, _id: -1 }).limit(half)).lean(),
		populateReply(Message.find({ ...filter, $or: [{ createdAt: { $gt: target.createdAt } }, { createdAt: target.createdAt, _id: { $gte: target._id } }] }).sort({ createdAt: 1, _id: 1 }).limit(half + 1)).lean(),
	]);
	const messages = [...before.reverse(), ...after].map(toMessageDto);
	const hasMoreBefore = before.length === half;
	const hasMoreAfter = after.length === half + 1;
	res.json({ success: true, messages: hasMoreAfter ? messages.slice(0, -1) : messages, hasMoreBefore, hasMoreAfter });
});


// POST /api/messages/:messageId/star { starred: boolean }
const starMessage = asyncHandler(async (req, res) => {
	const { msg, chat } = await requireOwnedMessage(req.params.messageId, req.user._id);
	const starred = !!req.body.starred;
	const uid = String(req.user._id);
	msg.starredBy = (msg.starredBy || []).filter((id) => String(id) !== uid);
	if (starred) msg.starredBy.push(req.user._id);
	await msg.save();
	res.json({ success: true, messageId: String(msg._id), starred, starredBy: msg.starredBy.map((id) => String(id)) });
});

// GET /api/messages/starred/list?chatId=&q=
const listStarred = asyncHandler(async (req, res) => {
	const q = String(req.query.q || '').trim().slice(0, 200);
	const filter = { starredBy: req.user._id, deletedFor: { $ne: req.user._id }, deletedForEveryone: false };
	if (req.query.chatId) {
		const chat = await requireChatFor(req.query.chatId, req.user._id);
		filter.chat = chat._id;
	} else {
		// only chats user belongs to
		const chats = await Chat.find({ participants: req.user._id }, { _id: 1 }).lean();
		filter.chat = { $in: chats.map((c) => c._id) };
	}
	if (q) filter.content = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\module.exports = { listMessages, markChatRead, sendAttachments, searchMessages, editMessage, deleteMessage, reactToMessage, aroundMessage, EDIT_WINDOW_MS, DELETE_EVERYONE_WINDOW_MS };'), $options: 'i' };
	const messages = await populateReply(Message.find(filter).sort({ createdAt: -1 }).limit(100)).lean();
	res.json({ success: true, messages: messages.map(toMessageDto) });
});

// POST /api/messages/:messageId/forward { chatIds: [] }
const forwardMessage = asyncHandler(async (req, res) => {
	const { msg } = await requireOwnedMessage(req.params.messageId, req.user._id);
	if (msg.deletedForEveryone) throw new HttpError(400, 'Cannot forward a deleted message');
	const chatIds = Array.isArray(req.body.chatIds) ? req.body.chatIds.slice(0, 20) : [];
	if (!chatIds.length) throw new HttpError(400, 'Select at least one chat');
	const results = [];
	for (const cid of chatIds) {
		const chat = await requireChatFor(cid, req.user._id);
		const { dto } = await createMessage({
			chat,
			senderId: req.user._id,
			content: msg.content || '',
			attachments: msg.attachments || [],
			forwardedFrom: msg.sender,
		});
		results.push(dto);
	}
	res.status(201).json({ success: true, messages: results });
});

module.exports = { listMessages, markChatRead, sendAttachments, searchMessages, editMessage, deleteMessage, reactToMessage, aroundMessage, starMessage, listStarred, forwardMessage, EDIT_WINDOW_MS, DELETE_EVERYONE_WINDOW_MS };

