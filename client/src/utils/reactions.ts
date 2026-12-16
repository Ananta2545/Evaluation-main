import { REACTION_EMOJIS, type Reaction, type ReactionEmoji } from '~/types';

export interface ReactionGroup {
	emoji: ReactionEmoji;
	count: number;
	/** user ids, in the order they reacted */
	users: string[];
	mine: boolean;
}

/** Groups a message's reactions by emoji, in the picker's order, for the chips under a bubble */
export const groupReactions = (reactions: Reaction[] = [], me: string): ReactionGroup[] =>
	REACTION_EMOJIS.map((emoji) => {
		const users = reactions.filter((r) => r.emoji === emoji).map((r) => r.user);
		return { emoji, count: users.length, users, mine: users.includes(me) };
	}).filter((g) => g.count > 0);

/** `reactions` with my reaction replaced by `emoji` (null: removed), the same rule the server applies */
export const withMyReaction = (reactions: Reaction[] = [], me: string, emoji: ReactionEmoji | null): Reaction[] => [
	...reactions.filter((r) => r.user !== me),
	...(emoji ? [{ user: me, emoji }] : []),
];
