const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRateLimiter } = require('../src/utils/rateLimiter');

// A clock the test moves by hand, so nothing depends on how fast the machine is
const fakeClock = () => {
	let time = 1_000_000;
	return { now: () => time, advance: (ms) => (time += ms) };
};

test('a burst up to the capacity is allowed, then refused with the time until the next token', () => {
	const clock = fakeClock();
	const limiter = createRateLimiter({ capacity: 3, perSecond: 2, now: clock.now });
	for (let i = 0; i < 3; i++) assert.equal(limiter.take('ann').ok, true);
	assert.deepEqual(limiter.take('ann'), { ok: false, retryAfterMs: 500 });
});

test('tokens come back over time, but never more than the capacity', () => {
	const clock = fakeClock();
	const limiter = createRateLimiter({ capacity: 3, perSecond: 2, now: clock.now });
	for (let i = 0; i < 3; i++) limiter.take('ann');
	clock.advance(500);
	assert.equal(limiter.take('ann').ok, true);
	assert.equal(limiter.take('ann').ok, false);

	clock.advance(10_000);
	for (let i = 0; i < 3; i++) assert.equal(limiter.take('ann').ok, true);
	assert.equal(limiter.take('ann').ok, false);
});

test('every key has its own bucket', () => {
	const clock = fakeClock();
	const limiter = createRateLimiter({ capacity: 1, perSecond: 1, now: clock.now });
	assert.equal(limiter.take('ann').ok, true);
	assert.equal(limiter.take('ann').ok, false);
	assert.equal(limiter.take('bob').ok, true);
});

test('keys whose bucket is full again are forgotten after a minute', () => {
	const clock = fakeClock();
	const limiter = createRateLimiter({ capacity: 3, perSecond: 1, now: clock.now });
	limiter.take('ann');
	limiter.take('bob');
	assert.equal(limiter.size(), 2);
	clock.advance(61_000);
	limiter.take('cat');
	assert.equal(limiter.size(), 1);
});
