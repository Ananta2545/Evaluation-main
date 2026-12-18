const Message = require("../models/message.model");
const asyncHandler = require("../utils/asyncHandler");
const HttpError = require("../utils/httpError");
const { requireChatFor } = require("../utils/chatAccess");
const Chat = require('../models/chat.model');
const { toMessageDto } = require("../utils/messageDto");
const { kindOfMime } = require("../middleware/upload");
const { createMessage, searchMessages, setReaction, editMessage, deleteMessage, advanceStatus, setStarred } = require("../services/messageService");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// GET /api/messages/:chatId?limit=50&before=<messageId>
// Returns one page of messages, oldest first. `before` is the id of the oldest message you already have: pass it to get
// the page before that one. `hasMore` says if there are older messages still.
const listMessages = asyncHandler(async (req, res) => {
  const chat = await requireChatFor(req.params.chatId, req.user._id);
  const limit = Math.min(
    Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );

  const filter = { chat: chat._id };
  if (req.query.before) {
    const cursor = await Message.findOne(
      { _id: req.query.before, chat: chat._id },
      { createdAt: 1 },
    ).lean();
    if (!cursor) throw new HttpError(400, 'Unknown "before" message');
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
    ];
  }
  const page = await Message.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate('replyTo', 'content attachments sender type deletedAt isDeleted deletedFor')
    .lean();
  const hasMore = page.length > limit;
  // "Delete for me" is a per-user view: those messages are not returned to this person at all.
  const messages = page
    .slice(0, limit)
    .reverse()
    .filter((m) => !(m.deletedFor || []).some((id) => String(id) === String(req.user._id)))
    .map((m) => toMessageDto(m, req.user._id));
  res.json({ success: true, messages, hasMore });
});

const setMessageStar = asyncHandler(async (req, res) => {
	const message = await Message.findById(req.params.messageId, { chat: 1 }).lean();
	if (!message) throw new HttpError(404, 'Message not found');
	await requireChatFor(message.chat, req.user._id);
	const starred = req.body?.starred === true;
	const dto = await setStarred({ chatId: message.chat, messageId: req.params.messageId, userId: req.user._id, starred });
	res.json({ success: true, message: dto });
});

const listStarred = asyncHandler(async (req, res) => {
	const chats = await Chat.find({ participants: req.user._id }, { _id: 1 }).lean();
	const rows = await Message.find({ chat: { $in: chats.map((chat) => chat._id) }, starredBy: req.user._id, isDeleted: { $ne: true }, deletedFor: { $ne: req.user._id } })
		.sort({ createdAt: -1, _id: -1 }).populate('replyTo', 'content attachments sender type deletedAt isDeleted deletedFor').lean();
	res.json({ success: true, messages: rows.map((message) => toMessageDto(message, req.user._id)) });
});

const forwardMessage = asyncHandler(async (req, res) => {
	const source = await Message.findById(req.params.messageId).lean();
	if (!source || source.isDeleted || source.deletedAt || (source.deletedFor || []).some((id) => String(id) === String(req.user._id)))
		throw new HttpError(404, 'Message not found');
	await requireChatFor(source.chat, req.user._id);
	const requested = Array.isArray(req.body?.targetChatIds) ? [...new Set(req.body.targetChatIds.map(String))] : [];
	if (!requested.length || requested.length > 10) throw new HttpError(400, 'Choose between 1 and 10 chats');
	const targetChats = await Promise.all(requested.map((id) => requireChatFor(id, req.user._id)));
	const results = await Promise.all(targetChats.map((chat) => createMessage({
		chat,
		senderId: req.user._id,
		content: source.content || '',
		attachments: source.attachments || [],
		forwarded: true,
	})));
	res.status(201).json({ success: true, messages: results.map(({ dto }) => dto) });
});

// GET /api/messages/:chatId/search?q=&before=&limit= — text search in one chat (newest match first)
const searchInChat = asyncHandler(async (req, res) => {
  const chat = await requireChatFor(req.params.chatId, req.user._id);
  const result = await searchMessages({
    chatId: chat._id,
    viewerId: req.user._id,
    query: req.query.q,
    before: req.query.before,
    limit: req.query.limit,
  });
  res.json({ success: true, ...result });
});

// PUT /api/messages/:messageId/reaction { emoji } — set/change/remove my reaction (REST fallback for the socket event)
const reactToMessage = asyncHandler(async (req, res) => {
  const message = await Message.findOne({ _id: req.params.messageId }, { chat: 1 }).lean();
  if (!message) throw new HttpError(404, 'Message not found');
  await requireChatFor(message.chat, req.user._id);
  const dto = await setReaction({
    chatId: message.chat,
    messageId: req.params.messageId,
    userId: req.user._id,
    emoji: req.body?.emoji || '',
  });
  res.json({ success: true, message: dto });
});

// PUT /api/messages/:messageId { content } — sender only, within 15 minutes (REST fallback for the socket event)
const editMessageFor = asyncHandler(async (req, res) => {
  const message = await Message.findOne({ _id: req.params.messageId }, { chat: 1 }).lean();
  if (!message) throw new HttpError(404, 'Message not found');
  await requireChatFor(message.chat, req.user._id);
  const dto = await editMessage({
    chatId: message.chat,
    messageId: req.params.messageId,
    userId: req.user._id,
    content: req.body?.content || '',
  });
  res.json({ success: true, message: dto });
});

// DELETE /api/messages/:messageId { mode } — "me" always, "everyone" sender only within 15 minutes
const deleteMessageFor = asyncHandler(async (req, res) => {
  const message = await Message.findOne({ _id: req.params.messageId }, { chat: 1 }).lean();
  if (!message) throw new HttpError(404, 'Message not found');
  await requireChatFor(message.chat, req.user._id);
  const dto = await deleteMessage({
    chatId: message.chat,
    messageId: req.params.messageId,
    userId: req.user._id,
    mode: req.body?.mode || 'me',
  });
  res.json({ success: true, ...dto });
});

// PUT /api/messages/read/:chatId: I opened the chat, so everything the other person sent is read
const markChatRead = asyncHandler(async (req, res) => {
  const chat = await requireChatFor(req.params.chatId, req.user._id);
  const updated = await advanceStatus({
    chatId: chat._id,
    receiverId: req.user._id,
    status: "read",
  });
  res.json({ success: true, updated: updated.length });
});

// POST /api/messages/attachments (multipart: chatId, content?, id?, files[])
const sendAttachments = asyncHandler(async (req, res) => {
  const chat = await requireChatFor(req.body.chatId, req.user._id);
  const files = req.files || [];
  if (!files.length)
    throw new HttpError(400, "Please choose at least one file");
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
    content: String(req.body.content || "")
      .trim()
      .slice(0, 4000),
    attachments,
    replyTo: req.body.replyTo || null,
  });
  res.status(201).json({ success: true, message: dto });
});

module.exports = { listMessages, listStarred, setMessageStar, forwardMessage, searchInChat, markChatRead, sendAttachments, reactToMessage, editMessageFor, deleteMessageFor };
