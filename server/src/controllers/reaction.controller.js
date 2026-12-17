const asyncHandler = require('../utils/asyncHandler');
const { requireMessageAccess, getReactionsForMessage, setReaction, removeReaction } = require('../services/reactionService');

// GET /api/messages/:messageId/reactions
const getReactions = asyncHandler(async (req, res) => {
	const { message, chat } = await requireMessageAccess(req.params.messageId, req.user._id);
	const reactions = await getReactionsForMessage(message._id);
	const me = String(req.user._id);
	const userReaction = reactions.find((r) => r.userIds.includes(me))?.emoji || null;
	res.json({
		success: true,
		chatId: String(chat._id),
		messageId: String(message._id),
		reactions,
		userReaction,
	});
});

// POST /api/messages/:messageId/reactions and PUT /api/messages/:messageId/reactions
const upsertReaction = asyncHandler(async (req, res) => {
	const result = await setReaction({
		messageId: req.params.messageId,
		userId: req.user._id,
		emoji: req.body?.emoji,
	});
	res.json({ success: true, ...result });
});

// DELETE /api/messages/:messageId/reactions
const deleteReaction = asyncHandler(async (req, res) => {
	const result = await removeReaction({
		messageId: req.params.messageId,
		userId: req.user._id,
	});
	res.json({ success: true, ...result });
});

module.exports = { getReactions, upsertReaction, deleteReaction };
