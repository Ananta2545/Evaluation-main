import type { Message, Reaction } from '~/types';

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
	return [...byId.values()].sort((a, b) => timeOf(a) - timeOf(b));
};

/** A MongoDB-style id made in the browser, so a message has its final id before the server has seen it (see README: "message ids") */
export const makeMessageId = () => {
	const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
	const random = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
	return timestamp + random;
};

export const previewOf = (content?: string, hasAttachments?: boolean) => content || (hasAttachments ? '📎 Attachment' : '');

export interface GroupedReaction {
	emoji: string;
	count: number;
	reactedByMe: boolean;
}

/** Optimistically apply the same toggle/replace/remove rules the server enforces (one reaction per user). */
export const applyReactionLocally = (reactions: Reaction[] | undefined, userId: string, emoji: string | null): Reaction[] => {
	const current = reactions || [];
	const existing = current.find((r) => r.user === userId);
	const next = current.filter((r) => r.user !== userId);
	if (emoji && existing?.emoji !== emoji) next.push({ user: userId, emoji });
	return next;
};

/** Aggregate individual user reactions into per-emoji counts while preserving first-seen order. */
export const groupReactions = (reactions: Reaction[] | undefined, me: string): GroupedReaction[] => {
	if (!reactions?.length) return [];
	const byEmoji = new Map<string, GroupedReaction>();
	for (const r of reactions) {
		const entry = byEmoji.get(r.emoji);
		if (entry) {
			entry.count += 1;
			if (r.user === me) entry.reactedByMe = true;
		} else {
			byEmoji.set(r.emoji, { emoji: r.emoji, count: 1, reactedByMe: r.user === me });
		}
	}
	return [...byEmoji.values()];
};
