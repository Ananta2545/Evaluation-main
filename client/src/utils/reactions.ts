import type { Reaction } from '~/types';

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export interface ReactionGroup {
	emoji: string;
	count: number;
	reactedByMe: boolean;
}

const ORDER = new Map<string, number>(REACTION_EMOJIS.map((emoji, index) => [emoji, index]));

export const getMyReaction = (reactions: Reaction[] | undefined, userId: string): string | null => {
	if (!reactions?.length || !userId) return null;
	return reactions.find((r) => r.user === userId)?.emoji ?? null;
};

export const summarizeReactions = (reactions: Reaction[] | undefined, userId: string): ReactionGroup[] => {
	if (!reactions?.length) return [];
	const byEmoji = new Map<string, ReactionGroup>();
	for (const r of reactions) {
		if (!r?.emoji) continue;
		const existing = byEmoji.get(r.emoji);
		const isMine = !!userId && r.user === userId;
		if (existing) {
			existing.count += 1;
			if (isMine) existing.reactedByMe = true;
		} else {
			byEmoji.set(r.emoji, { emoji: r.emoji, count: 1, reactedByMe: isMine });
		}
	}
	return [...byEmoji.values()].sort((a, b) => (ORDER.get(a.emoji) ?? 99) - (ORDER.get(b.emoji) ?? 99));
};

export const applyOptimisticReaction = (reactions: Reaction[] | undefined, userId: string, emoji: string | null): Reaction[] => {
	const others = (reactions ?? []).filter((r) => r.user !== userId);
	return emoji ? [...others, { user: userId, emoji }] : others;
};
