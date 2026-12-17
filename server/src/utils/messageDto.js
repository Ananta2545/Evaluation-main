// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const deleted = Boolean(o.deletedAt);
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: deleted ? '' : o.content || '',
		attachments: deleted ? [] : o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		deleted,
		deletedAt: o.deletedAt || null,
		createdAt: o.createdAt,
	};
};

const toLastMessageSummary = (m) => {
	if (!m) return null;
	const deleted = Boolean(m.deletedAt);
	return {
		_id: String(m.messageId || m._id),
		content: deleted ? '' : m.content || '',
		hasAttachments: deleted ? false : Boolean(m.hasAttachments ?? (m.attachments && m.attachments.length > 0)),
		senderId: String(m.sender?._id || m.sender || m.senderId),
		status: m.status,
		deleted,
		createdAt: m.createdAt,
	};
};

module.exports = { toMessageDto, toLastMessageSummary };
