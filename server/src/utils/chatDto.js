const { isOnline } = require('../socket/realtime');

// What the chat list needs to show about a person
const MEMBER_FIELDS = 'name avatarUrl about lastSeenAt';

/**
 * The shape of a chat on the wire (REST and sockets). `chat.participants` must be populated with MEMBER_FIELDS.
 *  - one-to-one: `partner` is the other person (and whether they are online)
 *  - group: `name`, `members`, `admins` (ids) and `createdBy`; `partner` is null
 */
const toChatDto = (chat, viewerId, extra = {}) => {
	const base = { _id: String(chat._id), isGroup: !!chat.isGroup, lastActivityAt: chat.lastActivityAt, createdAt: chat.createdAt, keyEpoch: chat.keyEpoch || 0, needsRotation: !!chat.needsRotation, ...extra };
	if (chat.isGroup) {
		return {
			...base,
			name: chat.name,
			partner: null,
			members: chat.participants.map((p) => p.toJSON()),
			admins: (chat.admins || []).map(String),
			createdBy: chat.createdBy ? String(chat.createdBy) : null,
		};
	}
	const partner = chat.participants.find((p) => String(p._id) !== String(viewerId));
	return { ...base, partner: partner ? { ...partner.toJSON(), online: isOnline(partner._id) } : null };
};

module.exports = { MEMBER_FIELDS, toChatDto };
