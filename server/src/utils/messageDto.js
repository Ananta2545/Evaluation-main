const pick = (v) => (typeof v?.toObject === 'function' ? v.toObject() : v);

// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m) => {
	const o = pick(m);
	const reply = o.replyTo && typeof o.replyTo === 'object' && o.replyTo._id ? pick(o.replyTo) : null;
	return {
		_id: String(o._id),
		chat: String(o.chat?._id || o.chat),
		sender: String(o.sender?._id || o.sender),
		content: o.deletedForEveryone ? '' : (o.content || ''),
		attachments: o.deletedForEveryone ? [] : (o.attachments || []),
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
		editedAt: o.editedAt || null,
		deletedForEveryone: !!o.deletedForEveryone,
		reactions: (o.reactions || []).map((r) => ({ user: String(r.user?._id || r.user), emoji: r.emoji })),
		starredBy: (o.starredBy || []).map((id) => String(id?._id || id)),
		forwardedFrom: o.forwardedFrom ? String(o.forwardedFrom?._id || o.forwardedFrom) : null,
		encrypted: o.encrypted ? { v: o.encrypted.v, alg: o.encrypted.alg, iv: o.encrypted.iv, ciphertext: o.encrypted.ciphertext, keyId: o.encrypted.keyId } : null,
		replyTo: reply
			? {
					_id: String(reply._id),
					sender: String(reply.sender?._id || reply.sender),
					content: reply.deletedForEveryone ? '' : (reply.content || ''),
					attachments: reply.deletedForEveryone ? [] : (reply.attachments || []),
					deletedForEveryone: !!reply.deletedForEveryone,
			  }
			: o.replyTo
			? String(o.replyTo)
			: null,
	};
};

module.exports = { toMessageDto };

