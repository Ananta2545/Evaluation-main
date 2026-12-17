// Unit tests for the scroll-to-bottom helpers (assignment A2).
// Run with `npm test` in client/ (it compiles the TypeScript util first, then
// runs these with Node's built-in test runner, so no extra dependency is needed).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { NEAR_BOTTOM_THRESHOLD_PX, formatNewMessageCount, isNearBottom, summarizeNewMessages } from '../.test-dist/scrollToBottom.js';

const ME = 'me';
const PARTNER = 'partner';
const msg = (_id, sender) => ({ _id, sender });

test('isNearBottom: at the exact bottom and when the content is shorter than the screen', () => {
	assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true);
	assert.equal(isNearBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 400 }), true);
});

test('isNearBottom: the threshold boundary matches the follow-new-messages rule', () => {
	const justInside = { scrollHeight: 1000, scrollTop: 1000 - 400 - (NEAR_BOTTOM_THRESHOLD_PX - 1), clientHeight: 400 };
	const atThreshold = { scrollHeight: 1000, scrollTop: 1000 - 400 - NEAR_BOTTOM_THRESHOLD_PX, clientHeight: 400 };
	assert.equal(isNearBottom(justInside), true);
	assert.equal(isNearBottom(atThreshold), false);
	assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 0, clientHeight: 400 }), false);
});

test('summarizeNewMessages: counts only incoming messages that were not seen before', () => {
	const seen = new Set(['1', '2']);
	const messages = [msg('1', PARTNER), msg('2', ME), msg('3', PARTNER), msg('4', PARTNER)];
	assert.deepEqual(summarizeNewMessages(seen, messages, ME), { incoming: 2, own: false });
});

test("summarizeNewMessages: the reader's own new message never raises the count", () => {
	const seen = new Set(['1']);
	assert.deepEqual(summarizeNewMessages(seen, [msg('1', PARTNER), msg('2', ME)], ME), { incoming: 0, own: true });
});

test('summarizeNewMessages: a status update to an existing message is not new', () => {
	const seen = new Set(['1', '2']);
	const messages = [msg('1', ME), msg('2', PARTNER)];
	assert.deepEqual(summarizeNewMessages(seen, messages, ME), { incoming: 0, own: false });
});

test('summarizeNewMessages: own and incoming arriving together are reported separately', () => {
	const seen = new Set();
	const messages = [msg('1', PARTNER), msg('2', ME), msg('3', PARTNER)];
	assert.deepEqual(summarizeNewMessages(seen, messages, ME), { incoming: 2, own: true });
});

test('summarizeNewMessages: nothing on screen means nothing new', () => {
	assert.deepEqual(summarizeNewMessages(new Set(['1']), [], ME), { incoming: 0, own: false });
});

test('formatNewMessageCount: exact up to 99, capped after that', () => {
	assert.equal(formatNewMessageCount(1), '1');
	assert.equal(formatNewMessageCount(99), '99');
	assert.equal(formatNewMessageCount(100), '99+');
});
