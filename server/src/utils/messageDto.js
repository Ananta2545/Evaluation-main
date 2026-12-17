// The shape of a message on the wire (REST and sockets use the same one).
// Pass `viewerId` when serializing for a specific user so `starred` reflects only their own stars.
const toMessageDto = (m, viewerId = null) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const starred = viewerId ? (o.starredBy || []).some((id) => String(id) === String(viewerId)) : false;
	return {
		_id: String(o._id),
		chat: String(o.chat?._id || o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		forwarded: Boolean(o.forwarded),
		starred,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
