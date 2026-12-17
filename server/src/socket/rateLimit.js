// Per-user socket rate limits and spam guard, stored in process memory (keyed by user id so a second tab or reconnect
// does not reset the budget). `now` is injectable so tests can advance a fake clock without sleeping.

const createTokenBuckets = ({ capacity, refillPerSec, now = Date.now }) => {
	const buckets = new Map();

	const refilled = (bucket, at) => Math.min(capacity, bucket.tokens + ((at - bucket.updatedAt) / 1000) * refillPerSec);

	// Takes one token for `key`. Returns { allowed, retryAfterMs } (ms until one full token is available).
	const consume = (key) => {
		const at = now();
		const bucket = buckets.get(key) || { tokens: capacity, updatedAt: at };
		bucket.tokens = refilled(bucket, at);
		bucket.updatedAt = at;
		buckets.set(key, bucket);
		if (bucket.tokens >= 1) {
			bucket.tokens -= 1;
			return { allowed: true, retryAfterMs: 0 };
		}
		return { allowed: false, retryAfterMs: Math.ceil(((1 - bucket.tokens) / refillPerSec) * 1000) };
	};

	// Only forget full buckets: deleting on disconnect or while drained would let an abuser reset the limit by reconnecting.
	const sweep = () => {
		const at = now();
		for (const [key, bucket] of buckets) if (refilled(bucket, at) >= capacity) buckets.delete(key);
	};

	return { consume, sweep, size: () => buckets.size };
};

const createAbuseGuard = ({ repeatMax, repeatWindowMs, strikeMax, strikeWindowMs, cooldownMs, now = Date.now }) => {
	// per user: { blockedUntil, repeat: { text, count, since }, strikes: { count, since } }
	const users = new Map();
	const stateOf = (userId) => {
		if (!users.has(userId)) users.set(userId, { blockedUntil: 0, repeat: null, strikes: null });
		return users.get(userId);
	};
	const startCooldown = (state, at) => {
		state.blockedUntil = at + cooldownMs;
		state.repeat = null;
		state.strikes = null;
		return cooldownMs;
	};

	const cooldownLeft = (userId) => Math.max(0, (users.get(userId)?.blockedUntil || 0) - now());

	// Records a token-bucket refusal; returns cool-down ms if strikeMax is reached, else 0.
	const recordStrike = (userId) => {
		const at = now();
		const state = stateOf(userId);
		if (!state.strikes || at - state.strikes.since > strikeWindowMs) state.strikes = { count: 0, since: at };
		state.strikes.count += 1;
		return state.strikes.count >= strikeMax ? startCooldown(state, at) : 0;
	};

	// Tracks consecutive identical messages; returns cool-down ms if count exceeds repeatMax in the window, else 0.
	const recordText = (userId, text) => {
		const at = now();
		const state = stateOf(userId);
		const same = state.repeat && state.repeat.text === text && at - state.repeat.since <= repeatWindowMs;
		state.repeat = same ? { ...state.repeat, count: state.repeat.count + 1 } : { text, count: 1, since: at };
		return state.repeat.count > repeatMax ? startCooldown(state, at) : 0;
	};

	const sweep = () => {
		const at = now();
		for (const [userId, s] of users) {
			const repeatOver = !s.repeat || at - s.repeat.since > repeatWindowMs;
			const strikesOver = !s.strikes || at - s.strikes.since > strikeWindowMs;
			if (s.blockedUntil <= at && repeatOver && strikesOver) users.delete(userId);
		}
	};

	return { cooldownLeft, recordStrike, recordText, sweep, size: () => users.size };
};

// Returns { message(userId, text), typing(userId), sweep() }; refused message verdicts include reason ('rate' | 'cooldown' | 'repeat').
const createSocketLimiter = (config, now = Date.now) => {
	const messages = createTokenBuckets({ capacity: config.messageBurst, refillPerSec: config.messagePerSec, now });
	const typing = createTokenBuckets({ capacity: config.typingBurst, refillPerSec: config.typingPerSec, now });
	const guard = createAbuseGuard({ ...config, now });

	const refuse = (reason, retryAfterMs) => ({ allowed: false, reason, retryAfterMs });

	const message = (userId, text) => {
		const left = guard.cooldownLeft(userId);
		if (left) return refuse('cooldown', left); // refused during cool-down without spending a token

		const bucket = messages.consume(userId);
		if (!bucket.allowed) {
			const cooldown = guard.recordStrike(userId);
			return cooldown ? refuse('cooldown', cooldown) : refuse('rate', bucket.retryAfterMs);
		}
		const cooldown = guard.recordText(userId, text);
		return cooldown ? refuse('repeat', cooldown) : { allowed: true, retryAfterMs: 0 };
	};

	// Typing is best effort: dropped silently over limit or during cool-down, with no strikes.
	const typingAllowed = (userId) => guard.cooldownLeft(userId) === 0 && typing.consume(userId).allowed;

	const sweep = () => {
		messages.sweep();
		typing.sweep();
		guard.sweep();
	};

	return { message, typing: typingAllowed, sweep };
};

module.exports = { createTokenBuckets, createAbuseGuard, createSocketLimiter };
