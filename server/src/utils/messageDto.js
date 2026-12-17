// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const reply = o.replyTo && typeof o.replyTo === 'object' && o.replyTo._id ? o.replyTo : null;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		reactions: (o.reactions || [])
			.filter((r) => r?.emoji && r.users?.length)
			.map((r) => ({
				emoji: r.emoji,
				count: r.users.length,
				users: r.users.map((u) => String(u?._id || u)),
			})),
		replyTo: o.replyTo
			? reply
				? {
						_id: String(reply._id),
						sender: String(reply.sender?._id || reply.sender),
						content: reply.content || '',
						attachments: reply.attachments || [],
						deleted: !!reply.deletedAt || !!reply.isDeleted,
					}
				: { _id: String(o.replyTo), sender: '', content: '', attachments: [], deleted: true }
			: null,
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
