import type { Message } from '~/types';

const statusRank: Record<string, number> = { failed: 0, sending: 1, sent: 2, delivered: 3, read: 4 };
const rankOf = (status?: string) => statusRank[status || 'sent'] ?? 2;
const timeOf = (m: Message) => new Date(m.createdAt).getTime() || 0;

/**
 * Puts new messages into a list: by id, oldest first. A message that is already there is updated, but its status never
 * goes backwards (a late "sent" must not undo "read").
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
		byId.set(id, { ...existing, ...m, status });
	}
	return [...byId.values()].sort((a, b) => timeOf(a) - timeOf(b) || String(a._id).localeCompare(String(b._id)));
};

let idCounter = Math.floor(Math.random() * 0xffffff);

/**
 * A MongoDB-style id made in the browser, so a message has its final id before the server has seen it (see README: "message ids").
 * Includes a monotonic counter so messages queued offline in the same second preserve exact creation order.
 */
export const makeMessageId = () => {
	const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
	idCounter = (idCounter + 1) & 0xffffff;
	const counter = idCounter.toString(16).padStart(6, '0');
	const random = Array.from({ length: 10 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
	return timestamp + counter + random;
};

export const previewOf = (content?: string, hasAttachments?: boolean) => content || (hasAttachments ? '📎 Attachment' : '');
