const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { requireChatFor, isId } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const { createMessage, advanceStatus } = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;
const MAX_QUERY_LENGTH = 100;
const HAS_TOKEN_CHAR = /[\p{L}\p{N}]/u;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parseLimit = (raw, fallback, max) => Math.min(Math.max(parseInt(raw, 10) || fallback, 1), max);

const olderThan = (cursor) => ({
	$or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }],
});

const newerThan = (cursor) => ({
	$or: [{ createdAt: { $gt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $gt: cursor._id } }],
});

const findCursor = async (chatId, messageId, label, projection = { createdAt: 1 }) => {
	if (!isId(messageId)) throw new HttpError(400, `Unknown "${label}" message`);
	const cursor = await Message.findOne({ _id: messageId, chat: chatId }, projection).lean();
	if (!cursor) throw new HttpError(400, `Unknown "${label}" message`);
	return cursor;
};

const buildSearchFilter = async (chatId, query) => {
	const regexFilter = { chat: chatId, content: { $regex: escapeRegex(query), $options: 'i' } };
	if (!HAS_TOKEN_CHAR.test(query)) return regexFilter;

	const phrase = JSON.stringify(query.replace(/"/g, ' ').trim());
	const textFilter = { chat: chatId, $text: { $search: phrase } };
	// Prefer the compound (chat, content) text index; fall back to substring regex for partial-word queries
	return (await Message.exists(textFilter)) ? textFilter : regexFilter;
};

// GET /api/messages/:chatId?limit=50&before=<messageId> | after=<messageId> | around=<messageId>
// Returns one page of messages, oldest first.
const listMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const limit = parseLimit(req.query.limit, DEFAULT_LIMIT, MAX_LIMIT);
	const cursors = ['before', 'after', 'around'].filter((k) => req.query[k]);
	if (cursors.length > 1) throw new HttpError(400, 'Specify at most one of "before", "after", or "around"');

	if (req.query.around) {
		const target = await findCursor(chat._id, req.query.around, 'around', null);
		const half = Math.floor(limit / 2);
		const newerLimit = Math.max(0, limit - half - 1);
		const [olderPage, newerPage] = await Promise.all([
			Message.find({ chat: chat._id, ...olderThan(target) }).sort({ createdAt: -1, _id: -1 }).limit(half + 1).lean(),
			Message.find({ chat: chat._id, ...newerThan(target) }).sort({ createdAt: 1, _id: 1 }).limit(newerLimit + 1).lean(),
		]);
		const messages = [...olderPage.slice(0, half).reverse(), target, ...newerPage.slice(0, newerLimit)].map(toMessageDto);
		return res.json({ success: true, messages, hasMore: olderPage.length > half, hasNewer: newerPage.length > newerLimit });
	}

	if (req.query.after) {
		const cursor = await findCursor(chat._id, req.query.after, 'after');
		const page = await Message.find({ chat: chat._id, ...newerThan(cursor) }).sort({ createdAt: 1, _id: 1 }).limit(limit + 1).lean();
		return res.json({ success: true, messages: page.slice(0, limit).map(toMessageDto), hasNewer: page.length > limit });
	}

	const filter = { chat: chat._id };
	if (req.query.before) Object.assign(filter, olderThan(await findCursor(chat._id, req.query.before, 'before')));
	const page = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
	res.json({ success: true, messages: page.slice(0, limit).reverse().map(toMessageDto), hasMore: page.length > limit });
});

// GET /api/messages/:chatId/search?q=<query>&limit=20&before=<messageId>
// Returns matching messages in the chat, newest first, with cursor pagination.
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const q = String(req.query.q || '').trim().slice(0, MAX_QUERY_LENGTH);
	if (!q) throw new HttpError(400, 'Search query is required');
	const limit = parseLimit(req.query.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);

	const baseFilter = await buildSearchFilter(chat._id, q);
	const pageFilter = { ...baseFilter };
	if (req.query.before) Object.assign(pageFilter, olderThan(await findCursor(chat._id, req.query.before, 'before')));

	const [page, total] = await Promise.all([
		Message.find(pageFilter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean(),
		Message.countDocuments(baseFilter),
	]);
	const hasMore = page.length > limit;
	const matches = page.slice(0, limit).map(toMessageDto);
	res.json({ success: true, matches, total, hasMore });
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

module.exports = { listMessages, searchMessages, markChatRead, sendAttachments };
