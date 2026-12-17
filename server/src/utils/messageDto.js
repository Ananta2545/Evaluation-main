// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;

	// B3: deleted messages lose their content and attachments for everyone
	if (o.deletedForEveryone) {
		return {
			_id: String(o._id),
			chat: String(o.chat),
			sender: String(o.sender?._id || o.sender),
			content: '',
			attachments: [],
			type: o.type || 'text',
			status: o.status,
			createdAt: o.createdAt,
			deletedForEveryone: true,
			reactions: [],
			replyTo: null,
			editedAt: null,
		};
	}

	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.content || '',
		attachments: o.attachments || [],
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
		// B1: reply snapshot
		replyTo: o.replyTo?._id
			? { _id: String(o.replyTo._id), content: o.replyTo.content || '', sender: String(o.replyTo.sender) }
			: null,
		// B2: reactions
		reactions: (o.reactions || []).map((r) => ({ emoji: r.emoji, userId: String(r.userId) })),
		// B4: edited
		editedAt: o.editedAt || null,
		deletedForEveryone: false,
	};
};

module.exports = { toMessageDto };
