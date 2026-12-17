// The shape of a message on the wire (REST and sockets use the same one)

const PREVIEW_LENGTH = 200;

// The quoted preview inside a reply: enough to show who said what, without sending the whole original again.
// A missing original (deleted since) still gets a preview, marked deleted, so the reply renders instead of breaking.
const toReplyPreview = (replyId, original) => {
	if (!original) return { _id: String(replyId), sender: null, content: '', hasAttachments: false, deleted: true };
	const first = (original.attachments || [])[0];
	return {
		_id: String(original._id),
		sender: String(original.sender?._id || original.sender),
		content: (original.content || '').slice(0, PREVIEW_LENGTH),
		hasAttachments: !!(original.attachments || []).length,
		attachmentKind: first?.kind,
		attachmentName: first?.name,
		deleted: false,
	};
};

/**
 * `originals` (optional) maps a replied-to message id to that message, for callers that fetched a page of
 * messages at once. Without it, a populated `replyTo` on the message is used if there is one.
 */
const toMessageDto = (m, originals) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const replyId = o.replyTo?._id || o.replyTo;
	const original = replyId ? originals?.get(String(replyId)) || (o.replyTo?.sender ? o.replyTo : null) : null;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		replyTo: replyId ? toReplyPreview(replyId, original) : null,
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto };
