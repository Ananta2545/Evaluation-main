const toReplyPreview = (ref) => {
	if (!ref) return null;
	// If replyTo is still a raw ObjectId (or marked deleted), show the deleted fallback
	if (typeof ref === 'string' || ref._bsontype === 'ObjectId') {
		return { _id: String(ref), sender: null, content: '', attachments: [], deleted: true };
	}
	const deleted = Boolean(ref.deleted || ref.deletedAt || ref.isDeleted);
	return {
		_id: String(ref._id),
		sender: ref.sender ? String(ref.sender?._id || ref.sender) : null,
		content: deleted ? '' : ref.content || '',
		attachments: deleted
			? []
			: (ref.attachments || []).map((a) => ({
					url: a.url,
					name: a.name,
					kind: a.kind || 'file',
			  })),
		deleted,
	};
};

// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		replyTo: toReplyPreview(o.replyTo),
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };