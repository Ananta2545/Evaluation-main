// Unit tests for the socket rate limiter and abuse guard using an injectable fake clock.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createTokenBuckets, createAbuseGuard, createSocketLimiter } = require('../src/socket/rateLimit');

const makeClock = () => {
	let time = 1_000_000;
	const now = () => time;
	now.advance = (ms) => {
		time += ms;
	};
	return now;
};

const baseLimiterConfig = {
	messageBurst: 3,
	messagePerSec: 1,
	typingBurst: 2,
	typingPerSec: 1,
	repeatMax: 2,
	repeatWindowMs: 1000,
	strikeMax: 3,
	strikeWindowMs: 1000,
	cooldownMs: 5000,
};

test('token bucket allows a burst, returns exact retryAfterMs, and refills steadily', () => {
	const now = makeClock();
	const bucket = createTokenBuckets({ capacity: 3, refillPerSec: 2, now });

	assert.equal(bucket.consume('ann').allowed, true);
	assert.equal(bucket.consume('ann').allowed, true);
	assert.equal(bucket.consume('ann').allowed, true);
	assert.deepEqual(bucket.consume('ann'), { allowed: false, retryAfterMs: 500 });

	now.advance(500);
	assert.equal(bucket.consume('ann').allowed, true);
	assert.equal(bucket.consume('ann').allowed, false);
});

test('token bucket refill is capped at capacity', () => {
	const now = makeClock();
	const bucket = createTokenBuckets({ capacity: 3, refillPerSec: 2, now });

	for (let i = 0; i < 3; i++) bucket.consume('ann');
	now.advance(60_000);

	const results = Array.from({ length: 5 }, () => bucket.consume('ann').allowed);
	assert.deepEqual(results, [true, true, true, false, false]);
});

test('token buckets isolate users from each other', () => {
	const now = makeClock();
	const bucket = createTokenBuckets({ capacity: 1, refillPerSec: 1, now });

	assert.equal(bucket.consume('ann').allowed, true);
	assert.equal(bucket.consume('ann').allowed, false);
	assert.equal(bucket.consume('bob').allowed, true);
});

test('token bucket sweep keeps drained users and removes full ones', () => {
	const now = makeClock();
	const bucket = createTokenBuckets({ capacity: 2, refillPerSec: 1, now });

	bucket.consume('ann');
	bucket.consume('ann');
	bucket.consume('ann');
	bucket.consume('bob');

	bucket.sweep();
	assert.equal(bucket.size(), 2);

	now.advance(2000);
	bucket.sweep();
	assert.equal(bucket.size(), 0);
});

test('abuse guard starts a cool-down after more than repeatMax identical texts', () => {
	const now = makeClock();
	const guard = createAbuseGuard({ repeatMax: 2, repeatWindowMs: 1000, strikeMax: 3, strikeWindowMs: 1000, cooldownMs: 5000, now });

	assert.equal(guard.recordText('ann', 'hi'), 0);
	assert.equal(guard.recordText('ann', 'hi'), 0);
	assert.equal(guard.recordText('ann', 'hi'), 5000);
	assert.equal(guard.cooldownLeft('ann'), 5000);

	now.advance(2000);
	assert.equal(guard.cooldownLeft('ann'), 3000);

	now.advance(3000);
	assert.equal(guard.cooldownLeft('ann'), 0);
});

test('abuse guard resets repeat count on different text or after the window', () => {
	const now = makeClock();
	const guard = createAbuseGuard({ repeatMax: 2, repeatWindowMs: 1000, strikeMax: 3, strikeWindowMs: 1000, cooldownMs: 5000, now });

	assert.equal(guard.recordText('ann', 'hi'), 0);
	assert.equal(guard.recordText('ann', 'hi'), 0);
	assert.equal(guard.recordText('ann', 'bye'), 0);
	assert.equal(guard.recordText('ann', 'bye'), 0);

	now.advance(1001);
	assert.equal(guard.recordText('ann', 'bye'), 0);
});

test('abuse guard expires strike window and isolates users', () => {
	const now = makeClock();
	const guard = createAbuseGuard({ repeatMax: 2, repeatWindowMs: 1000, strikeMax: 3, strikeWindowMs: 1000, cooldownMs: 5000, now });

	assert.equal(guard.recordStrike('ann'), 0);
	assert.equal(guard.recordStrike('ann'), 0);
	now.advance(1001);

	assert.equal(guard.recordStrike('ann'), 0);
	assert.equal(guard.recordStrike('ann'), 0);
	assert.equal(guard.recordStrike('ann'), 5000);
	assert.equal(guard.cooldownLeft('bob'), 0);
});

test('abuse guard sweep keeps active cool-downs and drops quiet users', () => {
	const now = makeClock();
	const guard = createAbuseGuard({ repeatMax: 2, repeatWindowMs: 1000, strikeMax: 3, strikeWindowMs: 1000, cooldownMs: 5000, now });

	guard.recordText('ann', 'spam');
	guard.recordText('ann', 'spam');
	guard.recordText('ann', 'spam');
	guard.recordText('bob', 'hello');

	now.advance(2000);
	guard.sweep();

	assert.equal(guard.size(), 1);
	assert.equal(guard.cooldownLeft('ann'), 3000);
});

test('socket limiter reports exact rate refusal shape', () => {
	const now = makeClock();
	const limiter = createSocketLimiter(baseLimiterConfig, now);

	for (let i = 1; i <= 3; i++) assert.equal(limiter.message('ann', `m${i}`).allowed, true);
	assert.deepEqual(limiter.message('ann', 'm4'), { allowed: false, reason: 'rate', retryAfterMs: 1000 });
});

test('socket limiter moves from rate refusals to cool-down and recovers after cool-down', () => {
	const now = makeClock();
	const limiter = createSocketLimiter(baseLimiterConfig, now);

	const verdicts = Array.from({ length: 10 }, (_, i) => limiter.message('ann', `m${i}`));
	assert.deepEqual(verdicts.slice(0, 3).map((v) => v.allowed), [true, true, true]);
	assert.deepEqual(verdicts.slice(3, 5).map((v) => v.reason), ['rate', 'rate']);
	assert.equal(verdicts[5].reason, 'cooldown');
	assert.equal(verdicts[9].reason, 'cooldown');
	assert.equal(limiter.typing('ann'), false);

	now.advance(5000);
	assert.equal(limiter.message('ann', 'after').allowed, true);
});

test('socket limiter triggers repeat cool-down even with spare burst', () => {
	const now = makeClock();
	const limiter = createSocketLimiter({ ...baseLimiterConfig, messageBurst: 10 }, now);

	assert.equal(limiter.message('ann', 'same').allowed, true);
	assert.equal(limiter.message('ann', 'same').allowed, true);
	assert.deepEqual(limiter.message('ann', 'same'), { allowed: false, reason: 'repeat', retryAfterMs: 5000 });
	assert.equal(limiter.message('ann', 'different').reason, 'cooldown');
});

test('typing has its own budget and refills independently of messages', () => {
	const now = makeClock();
	const limiter = createSocketLimiter(baseLimiterConfig, now);

	assert.deepEqual([limiter.typing('ann'), limiter.typing('ann'), limiter.typing('ann')], [true, true, false]);
	assert.equal(limiter.message('ann', 'hello').allowed, true);

	now.advance(1000);
	assert.equal(limiter.typing('ann'), true);
});

test('limiting a spammer does not affect another user', () => {
	const now = makeClock();
	const limiter = createSocketLimiter(baseLimiterConfig, now);

	for (let i = 0; i < 6; i++) limiter.message('ann', `spam${i}`);
	assert.equal(limiter.message('ann', 'blocked').allowed, false);
	assert.equal(limiter.message('bob', 'normal').allowed, true);
	assert.equal(limiter.typing('bob'), true);
});
