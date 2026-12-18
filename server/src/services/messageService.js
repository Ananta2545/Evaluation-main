const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto, DELETED_PREVIEW } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

// Documented limits: editing and "delete for everyone" are sender only, within 15 minutes of creation.
// "Delete for me" has no time limit.
const MUTATION_WINDOW_MS = 15 * 60 * 1000;
const DELETE_FOR_EVERYONE_WINDOW_MS = MUTATION_WINDOW_MS;
const EDIT_WINDOW_MS = MUTATION_WINDOW_MS;

const replyFields = 'content attachments sender type deletedAt isDeleted deletedFor';

/** Only unlink files we saved ourselves under /uploads, never a path from user input. */
const removeAttachments = async (attachments = []) => {
	for (const attachment of attachments) {
		const url = String(attachment?.url || '');
		if (!url.startsWith('/uploads/')) continue;
		const name = path.basename(url);
		if (!/^[a-f0-9-]{36}(\.[a-z0-9]{1,8})?$/i.test(name)) continue;
		await fs.promises.unlink(path.join(UPLOAD_DIR, name)).catch(() => {});
	}
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null, forwarded = false }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		let replyToId = null;
		if (replyTo) {
			if (!mongoose.isValidObjectId(replyTo)) throw new HttpError(400, 'Invalid reply target');
			const original = await Message.findOne({ _id: replyTo, chat: chat._id }, { _id: 1 }).lean();
			if (!original) throw new HttpError(400, 'Reply target not found in this chat');
			replyToId = original._id;
		}
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo: replyToId, forwarded });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	await message.populate('replyTo', replyFields);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', toMessageDto(message, senderId));
	emitToUser(receiverId, 'newMessageReceived', toMessageDto(message, receiverId));
	return { message, dto: toMessageDto(message, senderId) };
};

const setStarred = async ({ chatId, messageId, userId, starred }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findOne({ _id: messageId, chat: chatId });
	if (!message || (message.deletedFor || []).some((id) => String(id) === String(userId)))
		throw new HttpError(404, 'Message not found in this chat');
	if (message.isDeleted || message.deletedAt) throw new HttpError(400, 'Message was deleted');
	if (starred) {
		await Message.updateOne({ _id: messageId }, { $addToSet: { starredBy: userId } });
		message.starredBy = [...(message.starredBy || []), userId];
	} else {
		await Message.updateOne({ _id: messageId }, { $pull: { starredBy: userId } });
		message.starredBy = (message.starredBy || []).filter((id) => String(id) !== String(userId));
	}
	return toMessageDto(message, userId);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Searches messages inside one chat (B5), newest match first.
 * Uses the `{ chat, content: 'text' }` index for normal words; very short or punctuation-only queries fall back to a
 * safely escaped regex (MongoDB text indexes ignore terms shorter than 3 characters). `before` pages further back in
 * time, so a client can collect every match. Messages deleted globally or "for me" are excluded.
 */
const searchMessages = async ({ chatId, viewerId, query, before = null, limit = 20 }) => {
	const text = String(query ?? '').trim().slice(0, 200);
	if (!text) throw new HttpError(400, 'Search query is empty');
	const size = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
	const useTextIndex = text.length >= 3;

	const filter = { chat: chatId, isDeleted: { $ne: true }, deletedFor: { $ne: viewerId } };
	if (useTextIndex) filter.$text = { $search: text };
	else filter.content = { $regex: escapeRegex(text), $options: 'i' };

	if (before) {
		if (!mongoose.isValidObjectId(before)) throw new HttpError(400, 'Invalid "before" message');
		const cursor = await Message.findOne({ _id: before, chat: chatId }, { createdAt: 1 }).lean();
		if (!cursor) throw new HttpError(400, 'Unknown "before" message');
		filter.$or = [
			{ createdAt: { $lt: cursor.createdAt } },
			{ createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
		];
	}

	// Total is the full match count (ignoring the "before" cursor) so clients can show "N results".
	const totalFilter = { ...filter };
	delete totalFilter.$or;
	const [total, rows] = await Promise.all([
		Message.countDocuments(totalFilter),
		Message.find(filter)
			.sort({ createdAt: -1, _id: -1 })
			.limit(size + 1)
			.populate('replyTo', replyFields)
			.lean(),
	]);
	return {
		query: text,
		total,
		hasMore: rows.length > size,
		matches: rows.slice(0, size).map((m) => toMessageDto(m, viewerId)),
	};
};

/**
 * Sets (or changes/removes) one person's reaction on one message.
 * An empty `emoji` removes that person's reaction; choosing another emoji replaces it, so there is at most one per person.
 * Everyone in the chat gets `messageReaction` with the same DTO, so both sides stay in sync live and after a reload.
 */
const setReaction = async ({ chatId, messageId, userId, emoji = '' }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');
	const clean = String(emoji ?? '').trim().slice(0, 16);

	const message = await Message.findOne({ _id: messageId, chat: chatId });
	if (!message || (message.deletedFor || []).some((id) => String(id) === String(userId)))
		throw new HttpError(404, 'Message not found in this chat');
	if (message.isDeleted || message.deletedAt) throw new HttpError(400, 'Message was deleted');

	const reactions = message.reactions || [];
	for (let i = reactions.length - 1; i >= 0; i -= 1) {
		const r = reactions[i];
		r.users = (r.users || []).filter((u) => String(u?._id || u) !== String(userId));
		if (!r.users.length) reactions.splice(i, 1);
	}
	if (clean) {
		const existing = reactions.find((r) => r.emoji === clean);
		if (existing) existing.users.push(userId);
		else reactions.push({ emoji: clean, users: [userId] });
	}
	message.markModified('reactions');
	await message.save();

	await message.populate('replyTo', replyFields);
	const chat = await Chat.findById(chatId).lean();
	if (chat) {
		emitToUser(String(userId), 'messageReaction', toMessageDto(message, userId));
		const receiverId = otherParticipant(chat, userId);
		if (receiverId) emitToUser(receiverId, 'messageReaction', toMessageDto(message, receiverId));
	}
	return toMessageDto(message, userId);
};

/**
 * Edits the text of a message (B4). Sender only, within 15 minutes of `createdAt`; attachments/reactions/replies stay.
 * Both people get `messageEdited` with their own viewer-specific DTO, so open screens and the chat-list preview update
 * live, and the new text is what a reload reads from the database.
 */
const editMessage = async ({ chatId, messageId, userId, content = '' }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');
	const clean = String(content ?? '').trim();
	if (!clean) throw new HttpError(400, 'Message is empty');
	if (clean.length > 4000) throw new HttpError(400, 'Message is too long (max 4000 characters)');

	const message = await Message.findOne({ _id: messageId, chat: chatId });
	if (!message || (message.deletedFor || []).some((id) => String(id) === String(userId)))
		throw new HttpError(404, 'Message not found in this chat');
	if (message.isDeleted || message.deletedAt) throw new HttpError(400, 'Message was deleted');
	if (String(message.sender) !== String(userId)) throw new HttpError(403, 'Only the sender can edit this message');
	if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS)
		throw new HttpError(403, 'Messages can only be edited within 15 minutes');

	message.content = clean;
	message.editedAt = new Date();
	await message.save();

	await message.populate('replyTo', replyFields);
	const chat = await Chat.findById(chatId).lean();
	const dto = toMessageDto(message, userId);
	emitToUser(String(userId), 'messageEdited', dto);
	if (chat) {
		const receiverId = otherParticipant(chat, userId);
		if (receiverId) emitToUser(receiverId, 'messageEdited', toMessageDto(message, receiverId));
	}
	return dto;
};

/**
 * Deletes a message for one person, or for everyone (sender only, within 15 minutes).
 *  - "me": add the user to `deletedFor`; their conversation and chat-list preview show a deleted placeholder, nobody else changes.
 *  - "everyone": empty the message, mark it deleted and remove its uploaded files from disk; everybody sees a placeholder.
 * A `messageDeleted` event is pushed to the affected people so open screens and the chat list update without a reload.
 */
const deleteMessage = async ({ chatId, messageId, userId, mode = 'me' }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new HttpError(400, 'Invalid message id');
	if (!['me', 'everyone'].includes(mode)) throw new HttpError(400, 'Unknown delete mode');

	const message = await Message.findOne({ _id: messageId, chat: chatId });
	if (!message || (message.deletedFor || []).some((id) => String(id) === String(userId)))
		throw new HttpError(404, 'Message not found in this chat');

	const preview = {
		_id: String(message._id),
		content: DELETED_PREVIEW,
		hasAttachments: false,
		senderId: String(message.sender),
		status: message.status,
		createdAt: message.createdAt,
	};

	if (mode === 'everyone') {
		if (String(message.sender) !== String(userId))
			throw new HttpError(403, 'Only the sender can delete for everyone');
		const age = Date.now() - new Date(message.createdAt).getTime();
		if (age > DELETE_FOR_EVERYONE_WINDOW_MS)
			throw new HttpError(403, 'Delete for everyone is only available for 15 minutes');

		const attachments = (message.attachments || []).map((a) => (typeof a.toObject === 'function' ? a.toObject() : a));
		message.isDeleted = true;
		message.deletedAt = new Date();
		message.deletedBy = userId;
		message.content = '';
		message.attachments = [];
		message.reactions = [];
		message.markModified('attachments');
		message.markModified('reactions');
		await message.save();
		await removeAttachments(attachments);

		await message.populate('replyTo', replyFields);
		const chat = await Chat.findById(chatId).lean();
		const payload = {
			chatId: String(chatId),
			messageId: String(message._id),
			mode,
			message: toMessageDto(message, userId),
			preview,
		};
		emitToUser(String(userId), 'messageDeleted', payload);
		if (chat) {
			const receiverId = otherParticipant(chat, userId);
			if (receiverId) emitToUser(receiverId, 'messageDeleted', payload);
		}
		return payload;
	}

	if (!(message.deletedFor || []).some((id) => String(id) === String(userId))) {
		message.deletedFor = [...(message.deletedFor || []), userId];
		message.markModified('deletedFor');
		await message.save();
	}
	const payload = { chatId: String(chatId), messageId: String(message._id), mode, preview };
	emitToUser(String(userId), 'messageDeleted', payload);
	return payload;
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

module.exports = {
	createMessage,
	setStarred,
	searchMessages,
	setReaction,
	editMessage,
	deleteMessage,
	advanceStatus,
	isOnline,
	DELETE_FOR_EVERYONE_WINDOW_MS,
	EDIT_WINDOW_MS,
};
