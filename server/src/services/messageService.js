const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

const populateReply = async (message) => message.populate({ path: 'replyTo', select: '_id sender content attachments deletedForEveryone' });

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null, forwardedFrom = null, encrypted = null, type = 'text' }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let replyToId = null;
	if (replyTo && mongoose.isValidObjectId(replyTo)) {
		const original = await Message.findOne({ _id: replyTo, chat: chat._id }, { _id: 1 }).lean();
		if (original) replyToId = original._id;
	}

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({
			_id, chat: chat._id, sender: senderId, content, attachments, replyTo: replyToId,
			forwardedFrom: forwardedFrom && mongoose.isValidObjectId(forwardedFrom) ? forwardedFrom : null,
			encrypted: encrypted && encrypted.ciphertext ? { v: 1, alg: encrypted.alg || 'AES-GCM', iv: String(encrypted.iv || ''), ciphertext: String(encrypted.ciphertext || ''), keyId: String(encrypted.keyId || '') } : null,
			type: type === 'system' ? 'system' : 'text',
		});
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	await populateReply(message);
	const dto = toMessageDto(message);
	emitToUser(senderId, 'messageSent', dto);
	const recipients = (chat.participants || []).map((p) => String(p._id || p)).filter((id) => id !== String(senderId));
	for (const rid of recipients) emitToUser(rid, 'newMessageReceived', dto);
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const Chat = require('../models/chat.model');
	const chat = await Chat.findById(chatId, { participants: 1, isGroup: 1 }).lean();
	const isGroup = !!chat?.isGroup;
	const recipientCount = Math.max(0, (chat?.participants || []).length - 1);

	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1, deliveredTo: 1, readBy: 1, status: 1 }).lean();
	if (!rows.length) return [];

	const changed = [];
	for (const row of rows) {
		const patch = {};
		const deliveredTo = new Set((row.deliveredTo || []).map(String));
		const readBy = new Set((row.readBy || []).map(String));
		if (status === 'delivered' || status === 'read') deliveredTo.add(String(receiverId));
		if (status === 'read') readBy.add(String(receiverId));
		patch.deliveredTo = [...deliveredTo];
		patch.readBy = [...readBy];

		let next = row.status;
		if (isGroup) {
			if (readBy.size >= recipientCount && recipientCount > 0) next = 'read';
			else if (deliveredTo.size >= 1) next = 'delivered';
		} else {
			next = status;
		}
		// never go backwards
		if (STATUS_RANK[next] > STATUS_RANK[row.status]) patch.status = next;
		const statusChanged = patch.status && patch.status !== row.status;
		await Message.updateOne({ _id: row._id }, { $set: patch });
		if (statusChanged) changed.push({ ...row, status: patch.status });
	}

	const bySender = new Map();
	for (const row of changed) {
		const key = String(row.sender);
		const arr = bySender.get(key) || [];
		arr.push({ id: String(row._id), status: row.status });
		bySender.set(key, arr);
	}
	for (const [senderId, items] of bySender) {
		// emit per-status (simple)
		const byStatus = new Map();
		for (const it of items) { byStatus.set(it.status, [...(byStatus.get(it.status) || []), it.id]); }
		for (const [st, ids] of byStatus) emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status: st });
	}
	return changed.map((r) => String(r._id));
};

module.exports = { createMessage, advanceStatus, isOnline };
