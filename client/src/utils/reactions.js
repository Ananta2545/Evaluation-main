/**
 * Applies a reaction list from the server (HTTP reply or socket event) unless it is older than what is
 * already shown: replies can arrive out of order across tabs, and a slow one must not wipe a newer reaction.
 * Plain JS (with reactions.d.ts for types) so the server test suite can exercise the exact client rule.
 */
export const applyReactions = (message, reactions, reactionsRev) =>
	reactionsRev < (message.reactionsRev || 0) ? message : { ...message, reactions, reactionsRev };
