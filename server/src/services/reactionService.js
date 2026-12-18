const mongoose = require('mongoose');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { isId } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser } = require('../socket/realtime');

const ALLOWED_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const updateReaction = async ({ chat, messageId, userId, emoji }) => {
	if (typeof messageId !== 'string' || !isId(messageId)) {
		throw new HttpError(400, 'Invalid message id');
	}
	if (emoji !== null && !ALLOWED_EMOJIS.includes(emoji)) {
		throw new HttpError(400, 'Invalid reaction emoji');
	}

	const actorId = new mongoose.Types.ObjectId(String(userId));
	// Remove only this user's old reaction; leave the other participant's reaction untouched.
	const remaining = {
		$filter: {
			input: { $ifNull: ['$reactions', []] },
			as: 'reaction',
			cond: { $ne: ['$$reaction.userId', actorId] },
		},
	};

	// Perform removal and addition in the same atomic operation, even when two tabs react at once.
	const reactions = emoji === null
		? remaining
		: { $concatArrays: [remaining, [{ userId: actorId, emoji }]] };

	const message = await Message.findOneAndUpdate(
		{ _id: messageId, chat: chat._id },
		[
			{
				$set: {
					reactions,
					reactionVersion: { $add: [{ $ifNull: ['$reactionVersion', 0] }, 1] },
				},
			},
		],
		{ new: true, timestamps: false }
	);

	if (!message) throw new HttpError(404, 'Message not found');

	const dto = toMessageDto(message);
	const update = {
		chatId: dto.chat,
		messageId: dto._id,
		reactions: dto.reactions,
		reactionVersion: dto.reactionVersion,
	};

	// Each person's room includes every connected browser tab and device.
	for (const participant of chat.participants) {
		emitToUser(participant, 'messageReactionsUpdated', update);
	}
	return update;
};

module.exports = { updateReaction };
