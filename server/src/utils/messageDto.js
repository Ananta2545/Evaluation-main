// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const deleted = !!o.deletedAt;
	// `deletedFor` is never sent: who hid a message is private to each person
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: deleted ? '' : o.content || '',
		attachments: deleted ? [] : o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		deleted,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
