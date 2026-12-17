const { createRateLimiter } = require('../utils/rateLimiter');

/**
 * Limits per person, not per socket: all the open apps of a person share them, so opening more tabs does not help a
 * spammer. They are checked before any database work, so a flood costs the server almost nothing.
 * See docs/ARCHITECTURE.md, "Limits and abuse protection".
 */
const DEFAULT_LIMITS = {
	// newMessage: a quick burst ("hi" / "how are you" / "?"), then one a second, which is more than anyone types
	message: { capacity: 10, perSecond: 1 },
	// typing / stopTyping: the app sends at most one every 2.5 s
	typing: { capacity: 5, perSecond: 1 },
	// message_delivered / messages_read: the app sends one per arriving message, so these are generous
	receipt: { capacity: 100, perSecond: 20 },
};

const seconds = (ms) => Math.max(1, Math.ceil(ms / 1000));

/** The answer (ack) to a refused event: `code` is for the app, `error` is a sentence it can show as is */
const refuse = (code, error, retryAfterMs) => ({ ok: false, code, error, ...(retryAfterMs > 0 ? { retryAfterMs: Math.ceil(retryAfterMs) } : {}) });

// Tests pass a few smaller limits; every limit that is not given keeps its default
const mergeLimits = (overrides = {}) =>
	Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([name, value]) => [name, { ...value, ...overrides[name] }]));

/** Every check returns null when the event may go ahead, or else the refusal to send back */
const createAbuseGuard = (overrides) => {
	const limits = mergeLimits(overrides);
	const messages = createRateLimiter(limits.message);
	const typing = createRateLimiter(limits.typing);
	const receipts = createRateLimiter(limits.receipt);

	const takeMessage = (userId) => {
		const { ok, retryAfterMs } = messages.take(userId);
		return ok ? null : refuse('RATE_LIMITED', `You're sending messages too fast. Try again in ${seconds(retryAfterMs)} s.`, retryAfterMs);
	};

	const takeTyping = (userId) => {
		const { ok, retryAfterMs } = typing.take(userId);
		return ok ? null : refuse('RATE_LIMITED', 'Too many typing events', retryAfterMs);
	};

	const takeReceipt = (userId) => {
		const { ok, retryAfterMs } = receipts.take(userId);
		return ok ? null : refuse('RATE_LIMITED', 'Too many read receipts', retryAfterMs);
	};

	return { limits, takeMessage, takeTyping, takeReceipt };
};

module.exports = { DEFAULT_LIMITS, createAbuseGuard, refuse };
