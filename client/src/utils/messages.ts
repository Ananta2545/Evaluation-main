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
	return [...byId.values()].sort((a, b) => timeOf(a) - timeOf(b));
};

/** The six quick picks in the reaction toolbar; matches the server's ALLOWED_REACTIONS order. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

/** Curated extended set for the full emoji selector (no extra dependency). */
export interface EmojiCategory {
	id: string;
	label: string;
	emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
	{ id: 'smileys', label: 'Smileys', emojis: ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤔', '😅', '😭', '😮', '😢', '😡', '🥳', '😴'] },
	{ id: 'gestures', label: 'Gestures', emojis: ['👍', '👎', '👏', '🙌', '🙏', '💪', '👋', '✌️', '🤝', '👀', '🫶', '❤️‍🔥'] },
	{ id: 'hearts', label: 'Hearts', emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💯', '💖', '💘'] },
	{ id: 'objects', label: 'Objects', emojis: ['🎉', '🎂', '🎁', '⚽', '🚗', '✈️', '💡', '📚', '☕', '🍕', '🌹', '🔥'] },
	{ id: 'nature', label: 'Nature', emojis: ['🌞', '🌙', '⭐', '🌈', '🔥', '💧', '🌊', '🌳', '🌸', '🐶', '🐱', '🦋'] },
];

export const ALL_PICKER_EMOJIS: string[] = [...new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis))];

/** Case-insensitive substring search over a small keyword map plus the raw emoji. */
const EMOJI_KEYWORDS: Record<string, string> = {
	'👍': 'thumbs up like yes approve',
	'❤️': 'heart love red',
	'😂': 'laugh funny joy tears',
	'😮': 'wow surprised open mouth',
	'😢': 'cry sad tears',
	'🙏': 'pray please thanks folded hands',
	'🎉': 'party celebration tada',
	'🔥': 'fire lit hot',
	'💯': 'hundred perfect score',
	'😍': 'love heart eyes',
	'🤔': 'thinking hmm',
	'👏': 'clap applause',
};

export const searchEmojis = (query: string): string[] => {
	const q = query.trim().toLowerCase();
	if (!q) return ALL_PICKER_EMOJIS;
	return ALL_PICKER_EMOJIS.filter((e) => EMOJI_KEYWORDS[e]?.includes(q) ?? false);
};

export const countsOf = (reactions?: { emoji: string }[]) => {
	const counts: Record<string, number> = {};
	for (const r of reactions || []) counts[r.emoji] = (counts[r.emoji] || 0) + 1;
	return counts;
};

export const myReactionOf = (reactions?: { user: string; emoji: string }[], me?: string) => reactions?.find((r) => r.user === me)?.emoji ?? null;

/** A MongoDB-style id made in the browser, so a message has its final id before the server has seen it (see README: "message ids") */
export const makeMessageId = () => {
	const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
	const random = Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
	return timestamp + random;
};

export const previewOf = (content?: string, hasAttachments?: boolean) => content || (hasAttachments ? '📎 Attachment' : '');
