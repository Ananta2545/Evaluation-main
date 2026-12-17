import type { Message } from '~/types';

const statusRank: Record<string, number> = {
	failed: 0,
	sending: 1,
	sent: 2,
	delivered: 3,
	read: 4,
};

const rankOf = (status?: string) => statusRank[status || 'sent'] ?? 2;

const timeOf = (m: Message) => new Date(m.createdAt).getTime() || 0;

const editTimeOf = (m: Message) =>
	m.editedAt ? new Date(m.editedAt).getTime() || 0 : 0;

/**
 * Puts new messages into a list: by id, oldest first.
 * A message that is already there is updated, but its status never
 * goes backwards and newer edited content is preserved.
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

		const status =
			rankOf(existing.status) > rankOf(m.status)
				? existing.status
				: m.status;

		// Preserve the content from the most recent edit.
		const latestContent =
			editTimeOf(existing) > editTimeOf(m) ? existing : m;

		byId.set(id, {
			...existing,
			...m,
			content: latestContent.content,
			editedAt: latestContent.editedAt,
			status,
		});
	}

	return [...byId.values()].sort((a, b) => timeOf(a) - timeOf(b));
};

/** A MongoDB-style id made in the browser, so a message has its final id before the server has seen it (see README: "message ids") */
export const makeMessageId = () => {
	const timestamp = Math.floor(Date.now() / 1000)
		.toString(16)
		.padStart(8, '0');

	const random = Array.from(
		{ length: 16 },
		() => Math.floor(Math.random() * 16).toString(16)
	).join('');

	return timestamp + random;
};

export const previewOf = (content?: string, hasAttachments?: boolean) =>
	content || (hasAttachments ? '📎 Attachment' : '');