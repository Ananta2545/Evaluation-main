import type { Reaction } from '~/types';

/** The reactions on offer. The server keeps the same allowlist and rejects anything else. */
export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export interface ReactionGroup {
	emoji: string;
	count: number;
	/** I am one of the people who reacted with this emoji */
	mine: boolean;
}

/** Reactions grouped for display: one chip per emoji, in picker order, with counts. */
export const groupReactions = (reactions: Reaction[] | undefined, me: string): ReactionGroup[] => {
	if (!reactions?.length) return [];
	const byEmoji = new Map<string, ReactionGroup>();
	for (const r of reactions) {
		const group = byEmoji.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false };
		group.count += 1;
		if (r.user === me) group.mine = true;
		byEmoji.set(r.emoji, group);
	}
	const order = (emoji: string) => {
		const i = (REACTION_EMOJIS as readonly string[]).indexOf(emoji);
		return i === -1 ? REACTION_EMOJIS.length : i;
	};
	return [...byEmoji.values()].sort((a, b) => order(a.emoji) - order(b.emoji));
};

/** My reaction after picking `emoji` (or removing it with null), applied locally before the server answers. */
export const withMyReaction = (reactions: Reaction[] | undefined, me: string, emoji: string | null): Reaction[] => {
	const others = (reactions || []).filter((r) => r.user !== me);
	return emoji ? [...others, { user: me, emoji }] : others;
};
