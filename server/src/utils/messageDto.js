const toReactionDtos = (reactions) =>
	(reactions || []).map((r) => ({
		userId: String(r.user?._id || r.user),
		emoji: r.emoji,
	}));

// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		reactions: toReactionDtos(o.reactions),
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto, toReactionDtos };