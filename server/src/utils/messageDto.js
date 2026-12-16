// The shape of a message on the wire (REST and sockets use the same one)
const toReactionsDto = (reactions) => (reactions || []).map((r) => ({ user: String(r.user?._id || r.user), emoji: r.emoji }));

const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		reactions: toReactionsDto(o.reactions),
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto, toReactionsDto };
