// The shape of a message on the wire (REST and sockets use the same one).
// `viewerId` matters for deletion: "delete for me" hides a message only from that person's DTO.
const ids = (list = []) => list.map((v) => String(v?._id || v));

const toMessageDto = (m, viewerId) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const globallyDeleted = !!o.isDeleted || !!o.deletedAt;
	const hiddenForViewer = !!viewerId && ids(o.deletedFor).includes(String(viewerId));
	const reply = o.replyTo && typeof o.replyTo === 'object' && o.replyTo._id ? o.replyTo : null;
	const replyGloballyDeleted = reply && (!!reply.isDeleted || !!reply.deletedAt);
	const replyHidden = !!viewerId && reply && ids(reply.deletedFor).includes(String(viewerId));
	const replyUnavailable = reply && (replyGloballyDeleted || replyHidden);

	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: globallyDeleted ? '' : o.content || '',
		attachments: globallyDeleted ? [] : o.attachments || [],
		reactions: globallyDeleted
			? []
			: (o.reactions || [])
					.filter((r) => r?.emoji && r.users?.length)
					.map((r) => ({
						emoji: r.emoji,
						count: r.users.length,
						users: ids(r.users),
					})),
		replyTo: o.replyTo
			? reply
				? {
						_id: String(reply._id),
						sender: String(reply.sender?._id || reply.sender),
						content: replyUnavailable ? '' : reply.content || '',
						attachments: replyUnavailable ? [] : reply.attachments || [],
						deleted: !!replyUnavailable,
					}
				: { _id: String(o.replyTo), sender: '', content: '', attachments: [], deleted: true }
			: null,
		type: o.type || 'text',
		status: o.status,
		forwarded: !!o.forwarded,
		isStarred: !!viewerId && ids(o.starredBy).includes(String(viewerId)),
		createdAt: o.createdAt,
		editedAt: o.editedAt || null,
		isDeleted: globallyDeleted,
		deletedAt: o.deletedAt || null,
		deletedBy: o.deletedBy ? String(o.deletedBy?._id || o.deletedBy) : null,
		hiddenForViewer,
	};
};

module.exports = { toMessageDto, DELETED_PREVIEW: 'This message was deleted' };
