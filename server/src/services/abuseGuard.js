const crypto = require('crypto');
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
	// Spam guard: the same text at most `max` times in `windowMs`, in any chats. Short texts ("ok", "👍") are not counted
	duplicate: { max: 3, windowMs: 60_000, minLength: 10 },
	// More than `after` refused messages in `windowMs` is a script, not a person: no messages at all for `forMs`
	mute: { after: 20, windowMs: 10_000, forMs: 60_000 },
	// Open apps (sockets) of one person at the same time: each costs memory, and database work when it connects
	socketsPerUser: 10,
};

// Texts remembered per person for the spam guard: more than the message limit lets through in a minute
const RECENT_TEXTS = 100;
const SWEEP_EVERY_MS = 60_000;

const seconds = (ms) => Math.max(1, Math.ceil(ms / 1000));

/** The answer (ack) to a refused event: `code` is for the app, `error` is a sentence it can show as is */
const refuse = (code, error, retryAfterMs) => ({ ok: false, code, error, ...(retryAfterMs > 0 ? { retryAfterMs: Math.ceil(retryAfterMs) } : {}) });

const mutedAnswer = (left) => refuse('MUTED', `Too many messages. You can send again in ${seconds(left)} s.`, left);

// Same text, whatever the case and spacing
const textKey = (content) => crypto.createHash('sha1').update(content.toLowerCase().replace(/\s+/g, ' ')).digest('base64');

// Tests pass a few smaller limits; every limit that is not given keeps its default
const mergeLimits = (overrides = {}) =>
	Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([name, value]) => [name, typeof value === 'object' ? { ...value, ...overrides[name] } : overrides[name] ?? value]));

/** Every check returns null when the event may go ahead, or else the refusal to send back */
const createAbuseGuard = (overrides) => {
	const limits = mergeLimits(overrides);
	const messages = createRateLimiter(limits.message);
	const typing = createRateLimiter(limits.typing);
	const receipts = createRateLimiter(limits.receipt);
	// Every refused message is a strike: `after` strikes in `windowMs` empty this bucket, and the person is muted
	const strikes = createRateLimiter({ capacity: limits.mute.after, perSecond: limits.mute.after / (limits.mute.windowMs / 1000) });
	const mutedUntil = new Map(); // userId -> when the mute ends
	const recentTexts = new Map(); // userId -> [{ key, id, at }], oldest first
	let lastSweep = Date.now();

	/** Returns true when this strike got the person muted */
	const strike = (userId) => {
		if (strikes.take(userId).ok) return false;
		mutedUntil.set(userId, Date.now() + limits.mute.forMs);
		console.warn(`[abuse] ${userId} muted for ${seconds(limits.mute.forMs)} s`);
		return true;
	};

	// Forgets people who have been quiet for a while, so memory does not grow with every user ever seen
	const sweep = (time) => {
		lastSweep = time;
		for (const [userId, texts] of recentTexts) if (texts.every((t) => time - t.at >= limits.duplicate.windowMs)) recentTexts.delete(userId);
		for (const [userId, until] of mutedUntil) if (until <= time) mutedUntil.delete(userId);
	};

	const takeMessage = (userId) => {
		const time = Date.now();
		if (time - lastSweep >= SWEEP_EVERY_MS) sweep(time);
		const mutedLeft = (mutedUntil.get(userId) || 0) - time;
		if (mutedLeft > 0) return mutedAnswer(mutedLeft);
		const { ok, retryAfterMs } = messages.take(userId);
		if (ok) return null;
		if (strike(userId)) return mutedAnswer(limits.mute.forMs);
		return refuse('RATE_LIMITED', `You're sending messages too fast. Try again in ${seconds(retryAfterMs)} s.`, retryAfterMs);
	};

	/**
	 * The spam guard: the same text over and over, like one message pasted into many chats. `id`: the message's id;
	 * sending a message that was already let through again (the retry button: same id) is not counted.
	 */
	const checkDuplicate = (userId, { id, content }) => {
		if (content.length < limits.duplicate.minLength) return null;
		const time = Date.now();
		const texts = (recentTexts.get(userId) || []).filter((t) => time - t.at < limits.duplicate.windowMs);
		recentTexts.set(userId, texts);
		if (id && texts.some((t) => t.id === id)) return null;
		const key = textKey(content);
		const same = texts.filter((t) => t.key === key);
		if (same.length >= limits.duplicate.max) {
			if (strike(userId)) return mutedAnswer(limits.mute.forMs);
			const retryAfterMs = same[0].at + limits.duplicate.windowMs - time;
			return refuse('DUPLICATE', `You already sent this message ${same.length} times. You can send it again in ${seconds(retryAfterMs)} s.`, retryAfterMs);
		}
		texts.push({ key, id, at: time });
		if (texts.length > RECENT_TEXTS) texts.shift();
		return null;
	};

	const takeTyping = (userId) => {
		const { ok, retryAfterMs } = typing.take(userId);
		return ok ? null : refuse('RATE_LIMITED', 'Too many typing events', retryAfterMs);
	};

	const takeReceipt = (userId) => {
		const { ok, retryAfterMs } = receipts.take(userId);
		return ok ? null : refuse('RATE_LIMITED', 'Too many read receipts', retryAfterMs);
	};

	return { limits, takeMessage, checkDuplicate, takeTyping, takeReceipt };
};

module.exports = { DEFAULT_LIMITS, createAbuseGuard, refuse };
