import type { MessageReaction, ReactionEmoji } from '~/types';

export const REACTION_EMOJIS: readonly string[] = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/** Returns the emoji the given user currently reacted with on this message, or null. */
export const getUserReaction = (reactions: MessageReaction[] | undefined, userId: string): string | null => {
	if (!reactions?.length || !userId) return null;
	const found = reactions.find((r) => r.userIds.includes(userId));
	return found ? found.emoji : null;
};

/**
 * Computes the next reactions list when `userId` sets their reaction to `nextEmoji`
 * (or removes it when `nextEmoji` is null). Enforces one reaction per user per message.
 */
export const applyOptimisticReaction = (
	reactions: MessageReaction[] | undefined,
	userId: string,
	nextEmoji: ReactionEmoji | null
): MessageReaction[] => {
	const cleaned: MessageReaction[] = [];
	let added = false;

	for (const r of reactions ?? []) {
		const hadUser = r.userIds.includes(userId);
		if (nextEmoji && r.emoji === nextEmoji) {
			added = true;
			if (hadUser) {
				cleaned.push(r);
			} else {
				const nextUsers = [...r.userIds, userId];
				cleaned.push({ emoji: r.emoji, count: nextUsers.length, userIds: nextUsers });
			}
			continue;
		}
		if (hadUser) {
			const nextUsers = r.userIds.filter((id) => id !== userId);
			if (nextUsers.length > 0) {
				cleaned.push({ emoji: r.emoji, count: nextUsers.length, userIds: nextUsers });
			}
		} else if (r.count > 0) {
			cleaned.push(r);
		}
	}

	if (nextEmoji && !added) {
		cleaned.push({ emoji: nextEmoji, count: 1, userIds: [userId] });
	}
	return cleaned;
};
