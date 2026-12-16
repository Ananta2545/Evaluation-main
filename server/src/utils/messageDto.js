const toSafeAttachments = (attachments = []) =>
	attachments.map((a) => ({
		url: a.url,
		...(a.name ? { name: a.name } : {}),
		kind: a.kind || 'file',
		...(a.mimetype ? { mimetype: a.mimetype } : {}),
		...(typeof a.size === 'number' ? { size: a.size } : {}),
	}));

const isDeletedForViewer = (target, viewerId) => {
	if (!target) return true;
	if (target.deleted || target.isDeleted || target.deletedAt || target.deletedForEveryone) return true;
	if (viewerId && Array.isArray(target.deletedFor)) {
		return target.deletedFor.some((id) => String(id) === String(viewerId));
	}
	return false;
};

const toReplyDto = (rawReply, { replyTargets, viewerId } = {}) => {
	if (!rawReply) return null;
	const replyId = String(rawReply._id || rawReply);
	const target =
		replyTargets instanceof Map
			? replyTargets.get(replyId)
			: typeof rawReply === 'object' && ('sender' in rawReply || 'deleted' in rawReply)
			? rawReply
			: null;

	if (isDeletedForViewer(target, viewerId)) {
		return { _id: replyId, deleted: true };
	}

	return {
		_id: String(target._id),
		sender: String(target.sender?._id || target.sender),
		content: target.content || '',
		attachments: toSafeAttachments(target.attachments || []),
		deleted: false,
	};
};

// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m, options = {}) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		type: o.type || 'text',
		replyTo: toReplyDto(o.replyTo, options),
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
