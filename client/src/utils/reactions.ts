import type { Reaction, ReactionState } from '~/types';

/** Whichever snapshot is newer: a late REST page or event must not undo a later reaction */
export const newerReactions = (current: ReactionState, incoming: ReactionState): ReactionState => {
	const newest = (incoming.reactionsVersion ?? 0) >= (current.reactionsVersion ?? 0) ? incoming : current;
	return { reactions: newest.reactions, reactionsVersion: newest.reactionsVersion };
};

/** The list as it will look once `userId` has reacted with `emoji` (null = removed) */
export const withReaction = (reactions: Reaction[] = [], userId: string, emoji: string | null) => {
	const others = reactions.filter((r) => r.user !== userId);
	return emoji ? [...others, { user: userId, emoji }] : others;
};

/** One entry per emoji, with how many people chose it and whether I am one of them */
export const groupReactions = (reactions: Reaction[], me: string) => {
	const groups = new Map<string, { emoji: string; count: number; mine: boolean }>();
	for (const { user, emoji } of reactions) {
		const group = groups.get(emoji) ?? { emoji, count: 0, mine: false };
		groups.set(emoji, { emoji, count: group.count + 1, mine: group.mine || user === me });
	}
	return [...groups.values()];
};
