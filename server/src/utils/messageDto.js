// The shape of a message on the wire (REST and sockets use the same one)
const toReactionsDto = (m) => ({
	reactions: (m.reactions || []).map((r) => ({ user: String(r.user), emoji: r.emoji })),
	reactionsVersion: m.reactionsVersion || 0,
});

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
		...toReactionsDto(o),
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto, toReactionsDto };
