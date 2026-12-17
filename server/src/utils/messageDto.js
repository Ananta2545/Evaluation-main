// The shape of a message on the wire (REST and sockets use the same one)
const toReactionsDto = (reactions) => {
	const list = Array.isArray(reactions) ? reactions : [];
	const clean = list
		.filter((r) => r && r.emoji)
		.map((r) => ({ user: String(r.user?._id || r.user), emoji: String(r.emoji) }));
	const counts = {};
	for (const r of clean) counts[r.emoji] = (counts[r.emoji] || 0) + 1;
	return { reactions: clean, reactionCounts: counts };
};

const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const { reactions, reactionCounts } = toReactionsDto(o.reactions);
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
		reactions,
		reactionCounts,
	};
};

module.exports = { toMessageDto, toReactionsDto };
