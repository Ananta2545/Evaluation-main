const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/**
 * Saves a message and delivers it live.
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
    const _id = id && mongoose.isValidObjectId(id) ? mongoose.Types.ObjectId.createFromHexString(String(id))
    : new mongoose.Types.ObjectId();

    let message = await Message.findById(_id);

    if (message) {
        if (String(message.sender) !== String(senderId)) {
            throw new Error('Message id already used');
        }
    } else {
        message = await Message.create({
            _id,
            chat: chat._id,
            sender: senderId,
            content,
            attachments,
        });

        await Chat.updateOne(
            { _id: chat._id },
            { $set: { lastActivityAt: message.createdAt } }
        );
    }

    const dto = toMessageDto(message);
    const receiverId = otherParticipant(chat, senderId);

    emitToUser(senderId, 'messageSent', dto);
    emitToUser(receiverId, 'newMessageReceived', dto);

    return { message, dto };
};

/**
 * Moves messages forward to a new status and notifies their senders.
 */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
    const filter = {
        chat: chatId,
        sender: { $ne: receiverId },
        status: {
            $in: Object.keys(STATUS_RANK).filter(
                (s) => STATUS_RANK[s] < STATUS_RANK[status]
            ),
        },
    };

    if (messageIds) {
        filter._id = {
            $in: messageIds.filter((id) => mongoose.isValidObjectId(id)),
        };
    }

    const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();

    if (!rows.length) return [];

    await Message.updateMany(
        { _id: { $in: rows.map((r) => r._id) } },
        { $set: { status } }
    );

    const bySender = new Map();

    for (const row of rows) {
        const key = String(row.sender);
        bySender.set(key, [
            ...(bySender.get(key) || []),
            String(row._id),
        ]);
    }

    for (const [senderId, ids] of bySender) {
        emitToUser(senderId, 'messages_status', {
            chatId: String(chatId),
            messageIds: ids,
            status,
        });
    }

    return rows.map((r) => String(r._id));
};

/**
 * Adds, changes, or removes a user's reaction and broadcasts the updated message.
 */
const setMessageReaction = async ({ chat, userId, messageId, emoji }) => {
    const message = await Message.findOne({
        _id: messageId,
        chat: chat._id,
    });

    if(!message) {
        throw new Error('Message not found');
    }

    const existingIndex = message.reactions.findIndex(
        (reaction) => String(reaction.user) === String(userId)
    );

    if (emoji === null) {
        if (existingIndex !== -1) {
            message.reactions.splice(existingIndex, 1);
        }
    } else if (existingIndex !== -1) {
        message.reactions[existingIndex].emoji = emoji;
    } else {
        message.reactions.push({ user: userId, emoji });
    }

    await message.save();

    const dto = toMessageDto(message);
    const receiverId = otherParticipant(chat, userId);

    emitToUser(userId, 'messageReactionUpdated', dto);
    emitToUser(receiverId, 'messageReactionUpdated', dto);

    return dto;
};

module.exports = {createMessage, advanceStatus, setMessageReaction, isOnline };
