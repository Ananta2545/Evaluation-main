import type { Message } from '~/types';

const statusRank: Record<string, number> = { failed: 0, sending: 1, sent: 2, delivered: 3, read: 4 };
const rankOf = (status?: string) => statusRank[status || 'sent'] ?? 2;
const timeOf = (m: Message) => new Date(m.createdAt).getTime() || 0;

/**
 * Puts new messages into a list: by id, oldest first. A message that is already there is updated, but its status never
 * goes backwards (a late "sent" must not undo "read"), and a deleted message stays deleted (a late echo must not bring
 * its text back).
 */
export const mergeMessages = (current: Message[], incoming: Message[]) => {
	const byId = new Map<string, Message>();
	for (const m of current) byId.set(String(m._id), m);
	for (const m of incoming) {
		if (!m?._id) continue;
		const id = String(m._id);
		const existing = byId.get(id);
		if (!existing) {
			byId.set(id, m);
			continue;
		}
		const status = rankOf(existing.status) > rankOf(m.status) ? existing.status : m.status;
		const deleted = existing.deleted || m.deleted;
		byId.set(id, { ...existing, ...m, status, ...(deleted ? { deleted: true, content: '', attachments: [] } : {}) });
	}
	return [...byId.values()].sort((a, b) => timeOf(a) - timeOf(b));
};

/** A MongoDB-style id made in the browser, so a message has its final id before the server has seen it (see README: "message ids") */
export const makeMessageId = () => {
	const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
	const random = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
	return timestamp + random;
};

export const DELETED_TEXT = 'This message was deleted';

export const previewOf = (content?: string, hasAttachments?: boolean, deleted?: boolean) => (deleted ? DELETED_TEXT : content || (hasAttachments ? '📎 Attachment' : ''));

/**
 * Mirrors the server's limit, only to decide whether to offer "Delete for everyone": the server checks it again and
 * has the last word (a clock that is off just gets a clear error).
 */
export const DELETE_FOR_EVERYONE_MS = 15 * 60 * 1000;

export const canDeleteForEveryone = (m: Message, me: string) =>
	m.sender === me && !m.deleted && Date.now() - new Date(m.createdAt).getTime() < DELETE_FOR_EVERYONE_MS;

/** Why "Delete for everyone" is not offered, so its absence does not look like a fault */
export const whyNotForEveryone = (m: Message, me: string) => {
	if (m.deleted || canDeleteForEveryone(m, me)) return null;
	if (m.sender !== me) return 'Only the sender can delete it for everyone.';
	return `Delete for everyone is only possible within ${DELETE_FOR_EVERYONE_MS / 60000} minutes of sending.`;
};
