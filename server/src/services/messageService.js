const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { toMessageDto, toLastMessageSummary } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const DELETE_FOR_EVERYONE_WINDOW_MS = 15 * 60 * 1000;
const UPLOAD_ROOT = path.resolve(UPLOAD_DIR);

/** Safely unlinks uploaded files for a deleted message, ignoring already-missing files. */
const removeAttachmentFiles = async (attachments = []) => {
	await Promise.all(
		attachments.map(async (att) => {
			if (!att?.url) return;
			const filename = path.basename(String(att.url));
			if (!filename || filename === '.' || filename === '..') return;
			const filePath = path.resolve(UPLOAD_ROOT, filename);
			// Guard against path traversal outside UPLOAD_DIR
			if (!filePath.startsWith(UPLOAD_ROOT + path.sep)) return;
			try {
				await fs.promises.unlink(filePath);
			} catch (err) {
				if (err.code !== 'ENOENT') throw err;
			}
		})
	);
};

/** Computes a user's visible last message and unread count for one chat. */
const getChatInboxState = async (chatId, userId) => {
	const [latest, unreadCount] = await Promise.all([
		Message.findOne({ chat: chatId, deletedFor: { $ne: userId } }).sort({ createdAt: -1, _id: -1 }).lean(),
		Message.countDocuments({
			chat: chatId,
			sender: { $ne: userId },
			status: { $ne: 'read' },
			deletedFor: { $ne: userId },
			deletedAt: null,
		}),
	]);
	return { lastMessage: toLastMessageSummary(latest), unreadCount };
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		deletedAt: null,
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

/**
 * Deletes a message for the requester ("me") or for all chat participants ("everyone").
 * "everyone" is sender-only within DELETE_FOR_EVERYONE_WINDOW_MS and removes attachment files from disk.
 */
const deleteMessage = async ({ chat, message, userId, scope }) => {
	if (scope !== 'me' && scope !== 'everyone') {
		throw new HttpError(400, 'Invalid delete scope (must be "me" or "everyone")');
	}

	const chatId = String(chat._id);
	const messageId = String(message._id);

	if (scope === 'me') {
		await Message.updateOne({ _id: message._id }, { $addToSet: { deletedFor: userId } });
		const inbox = await getChatInboxState(chat._id, userId);
		emitToUser(userId, 'messageDeleted', { chatId, messageId, scope: 'me', ...inbox });
		return { scope: 'me', messageId, ...inbox };
	}

	if (String(message.sender) !== String(userId)) {
		throw new HttpError(403, 'Only the sender can delete a message for everyone');
	}

	let current = message;
	if (!current.deletedAt) {
		const ageMs = Date.now() - new Date(current.createdAt).getTime();
		if (ageMs > DELETE_FOR_EVERYONE_WINDOW_MS) {
			throw new HttpError(400, 'You can only delete a message for everyone within 15 minutes');
		}
		const attachmentsToRemove = Array.isArray(current.attachments) ? current.attachments : [];
		// Atomically claim the deletion before touching disk so concurrent requests never unlink twice
		const updated = await Message.findOneAndUpdate(
			{ _id: message._id, deletedAt: null },
			{ $set: { deletedAt: new Date(), deletedBy: userId, content: '', attachments: [] } },
			{ new: true }
		);
		if (updated) {
			current = updated;
			await removeAttachmentFiles(attachmentsToRemove);
		} else {
			current = await Message.findById(message._id);
		}
	}

	const dto = toMessageDto(current);
	const receiverId = otherParticipant(chat, userId);
	const [senderInbox, receiverInbox] = await Promise.all([
		getChatInboxState(chat._id, userId),
		getChatInboxState(chat._id, receiverId),
	]);

	emitToUser(userId, 'messageDeleted', {
		chatId,
		messageId,
		scope: 'everyone',
		deletedAt: dto.deletedAt,
		...senderInbox,
	});
	emitToUser(receiverId, 'messageDeleted', {
		chatId,
		messageId,
		scope: 'everyone',
		deletedAt: dto.deletedAt,
		...receiverInbox,
	});

	return { scope: 'everyone', messageId, message: dto, ...senderInbox };
};

module.exports = { createMessage, advanceStatus, deleteMessage, isOnline, DELETE_FOR_EVERYONE_WINDOW_MS };
