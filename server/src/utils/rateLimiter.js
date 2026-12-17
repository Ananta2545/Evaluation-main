// A token bucket per key (a user id): up to `capacity` actions at once, then `perSecond` actions a second.
// Tokens are topped up when a key is used, so there are no timers. Keys whose bucket is full again are forgotten
// (at most once a minute), so memory does not grow with every user ever seen.
const SWEEP_EVERY_MS = 60_000;

const createRateLimiter = ({ capacity, perSecond, now = Date.now }) => {
	const buckets = new Map(); // key -> { tokens, at }
	let lastSweep = now();

	const tokensAt = (bucket, time) => Math.min(capacity, bucket.tokens + ((time - bucket.at) / 1000) * perSecond);

	const sweep = (time) => {
		lastSweep = time;
		for (const [key, bucket] of buckets) if (tokensAt(bucket, time) >= capacity) buckets.delete(key);
	};

	/** Spends one token of `key`. When there is none left: `ok: false` and how long until the next one */
	const take = (key) => {
		const time = now();
		if (time - lastSweep >= SWEEP_EVERY_MS) sweep(time);
		const bucket = buckets.get(key) ?? { tokens: capacity, at: time };
		bucket.tokens = tokensAt(bucket, time);
		bucket.at = time;
		buckets.set(key, bucket);
		if (bucket.tokens >= 1) {
			bucket.tokens -= 1;
			return { ok: true, retryAfterMs: 0 };
		}
		return { ok: false, retryAfterMs: Math.ceil(((1 - bucket.tokens) / perSecond) * 1000) };
	};

	return { take, size: () => buckets.size };
};

module.exports = { createRateLimiter };
