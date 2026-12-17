const Message = require('../models/message.model');
const Star = require('../models/star.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, findChatFor } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');

// The message, if it is in one of my chats. "Not in my chat" gets the same 404 as "does not exist",
// so nobody can find out which message ids exist.
const messageInMyChat = async (messageId, userId) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const message = await Message.findById(messageId, { chat: 1 }).lean();
	if (!message || !(await findChatFor(message.chat, userId))) throw new HttpError(404, 'Message not found');
	return message;
};

// Answers and tells my other open apps, so the star shows up everywhere I am logged in
const sendStarred = (res, userId, message, starred) => {
	const payload = { messageId: String(message._id), chatId: String(message.chat), starred };
	emitToUser(userId, 'message_starred', payload);
	res.json({ success: true, ...payload });
};

// PUT /api/messages/:messageId/star: starring twice keeps one star
const starMessage = asyncHandler(async (req, res) => {
	const message = await messageInMyChat(req.params.messageId, req.user._id);
	try {
		await Star.updateOne({ user: req.user._id, message: message._id }, { $setOnInsert: { chat: message.chat } }, { upsert: true });
	} catch (err) {
		if (err.code !== 11000) throw err; // two requests at once: the other one created it
	}
	sendStarred(res, req.user._id, message, true);
});

// DELETE /api/messages/:messageId/star: unstarring something that is not starred is fine
const unstarMessage = asyncHandler(async (req, res) => {
	const message = await messageInMyChat(req.params.messageId, req.user._id);
	await Star.deleteOne({ user: req.user._id, message: message._id });
	sendStarred(res, req.user._id, message, false);
});

module.exports = { starMessage, unstarMessage };
