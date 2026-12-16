const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/** Resolves and validates a reply target, ensuring it exists in the exact same chat. */
const resolveReplyTarget = async (replyToId, chatId) => {
	if (replyToId === undefined || replyToId === null || replyToId === '') return null;
	const validType = typeof replyToId === 'string' || replyToId instanceof mongoose.Types.ObjectId;
	if (!validType || !isId(replyToId)) throw new HttpError(400, 'Invalid reply message id');

	const target = await Message.findOne({ _id: replyToId, chat: chatId }, { replyTo: 0, __v: 0 }).lean();
	if (!target) throw new HttpError(400, 'Reply message not found in this chat');
	return target;
};

/** Batch-fetches reply targets within a chat so missing/deleted originals still keep their id for "Message deleted". */
const hydrateReplyTargets = async (messages, chatId) => {
	const replyIds = [
		...new Set(
			messages
				.map((m) => m.replyTo)
				.filter(Boolean)
				.map((ref) => String(ref._id || ref))
				.filter((id) => isId(id))
		),
	];
	if (!replyIds.length) return new Map();

	const docs = await Message.find({ _id: { $in: replyIds }, chat: chatId }, { replyTo: 0, __v: 0 }).lean();
	return new Map(docs.map((doc) => [String(doc._id), doc]));
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyTo = null }) => {
	const _id = id && isId(id) ? new mongoose.Types.ObjectId(String(id)) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	let replyTargets;
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId) || String(message.chat) !== String(chat._id)) {
			throw new HttpError(409, 'Message id already used');
		}
		replyTargets = await hydrateReplyTargets([message], chat._id);
	} else {
		const target = await resolveReplyTarget(replyTo, chat._id);
		message = await Message.create({
			_id,
			chat: chat._id,
			sender: senderId,
			content,
			attachments,
			replyTo: target ? target._id : null,
		});
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
		replyTargets = target ? new Map([[String(target._id), target]]) : new Map();
	}

	const receiverId = otherParticipant(chat, senderId);
	const dto = toMessageDto(message, { replyTargets, viewerId: senderId });
	const receiverDto = toMessageDto(message, { replyTargets, viewerId: receiverId });
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', receiverDto);
	return { message, dto };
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

module.exports = { createMessage, advanceStatus, hydrateReplyTargets, isOnline };
