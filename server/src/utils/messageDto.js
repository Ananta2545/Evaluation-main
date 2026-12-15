// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		// Only who reacted with what: the emoji is a whitelisted string, so the client can render it as is
		reactions: (o.reactions || []).map((r) => ({ user: String(r.user?._id || r.user), emoji: r.emoji })),
		reactionsRev: o.reactionsRev || 0,
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
