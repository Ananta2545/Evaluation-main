const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const {
    otherParticipant,
    requireChatFor,
    isId,
} = require('../utils/chatAccess');

const HttpError = require('../utils/httpError');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const EDIT_WINDOW_MS = 15 * 60 * 1000;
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
const editMessage = async ({
    chatId,
    messageId,
    senderId,
    content,
}) => {
    const chat = await requireChatFor(chatId, senderId);

    if (!isId(messageId)) {
        throw new HttpError(400, 'Invalid message id');
    }

    if (typeof content !== 'string') {
        throw new HttpError(400, 'Message must be text');
    }

    const text = content.trim();

    if (!text || text.length > 4000) {
        throw new HttpError(
            400,
            'Message must contain 1 to 4000 characters'
        );
    }

    const message = await Message.findOne({
        _id: messageId,
        chat: chat._id,
    });

    if (!message) {
        throw new HttpError(404, 'Message not found');
    }

    if (String(message.sender) !== String(senderId)) {
        throw new HttpError(403, 'You can only edit your own messages');
    }

    const now = new Date();
    const cutoff = new Date(now.getTime() - EDIT_WINDOW_MS);

    if (message.createdAt < cutoff) {
        throw new HttpError(403, 'Message editing time has expired');
    }

    if (!message.content?.trim()) {
        throw new HttpError(400, 'Only existing message text can be edited');
    }

    if (message.content === text) {
        return toMessageDto(message);
    }

    const updated = await Message.findOneAndUpdate(
        {
            _id: messageId,
            chat: chat._id,
            sender: senderId,
            createdAt: { $gte: cutoff },
        },
        {
            $set: {
                content: text,
                editedAt: now,
            },
        },
        { new: true, runValidators: true }
    );

    if (!updated) {
        throw new HttpError(409, 'Message could not be edited');
    }

    const dto = toMessageDto(updated);
    const receiverId = otherParticipant(chat, senderId);

    emitToUser(senderId, 'messageEdited', dto);
    emitToUser(receiverId, 'messageEdited', dto);

    return dto;
};

module.exports = {
    createMessage,
    editMessage,
    advanceStatus,
    isOnline,
};
