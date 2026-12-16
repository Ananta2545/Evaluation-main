import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../src/types.ts';
import {
	SCROLL_BOTTOM_THRESHOLD_PX,
	createUnreadTrackerState,
	formatUnreadBadge,
	isNearBottom,
	isOverflowing,
	reconcileMessages,
	resetUnreadCount,
} from '../src/utils/scrollUnread.ts';

const ME = 'user-me';
const PARTNER = 'user-partner';

const msg = (id: string, sender: string, createdAt: string, status: Message['status'] = 'sent'): Message => ({
	_id: id,
	chat: 'chat-1',
	sender,
	content: `msg-${id}`,
	status,
	createdAt,
});

test('isNearBottom preserves the 120px threshold and isOverflowing ignores 1px subpixel rounding', () => {
	assert.equal(SCROLL_BOTTOM_THRESHOLD_PX, 120);
	assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 481 }), true); // 119px
	assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 400, clientHeight: 480 }), false); // 120px
	assert.equal(isNearBottom({ scrollHeight: 1000, scrollTop: 200, clientHeight: 480 }), false); // 320px

	assert.equal(isOverflowing({ scrollHeight: 500, clientHeight: 500 }), false);
	assert.equal(isOverflowing({ scrollHeight: 501, clientHeight: 500 }), false);
	assert.equal(isOverflowing({ scrollHeight: 502, clientHeight: 500 }), true);
});

test('formatUnreadBadge caps counts above 99 at 99+', () => {
	assert.equal(formatUnreadBadge(1), '1');
	assert.equal(formatUnreadBadge(99), '99');
	assert.equal(formatUnreadBadge(100), '99+');
	assert.equal(formatUnreadBadge(250), '99+');
});

test('initial load never counts existing partner or own messages', () => {
	let state = createUnreadTrackerState();

	const loadingStep = reconcileMessages(state, [], { loading: true, currentUserId: ME, atBottom: true });
	state = loadingStep.state;
	assert.equal(state.initialized, false);
	assert.equal(state.unreadCount, 0);

	const initialMessages = [
		msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'),
		msg('m2', ME, '2026-01-01T10:01:00.000Z'),
		msg('m3', PARTNER, '2026-01-01T10:02:00.000Z'),
	];
	const initStep = reconcileMessages(state, initialMessages, { loading: false, currentUserId: ME, atBottom: false });
	assert.equal(initStep.isInitialBatch, true);
	assert.equal(initStep.newPartnerCount, 0);
	assert.equal(initStep.state.unreadCount, 0);
	assert.equal(initStep.state.seenIds.size, 3);
});

test('incoming partner messages count only when scrolled up and stay 0 at bottom', () => {
	let state = reconcileMessages(createUnreadTrackerState(), [msg('m1', PARTNER, '2026-01-01T10:00:00.000Z')], {
		loading: false,
		currentUserId: ME,
		atBottom: true,
	}).state;

	// At bottom: incoming partner message does not increment unreadCount
	const atBottomRes = reconcileMessages(
		state,
		[msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'), msg('m2', PARTNER, '2026-01-01T10:01:00.000Z')],
		{ loading: false, currentUserId: ME, atBottom: true }
	);
	state = atBottomRes.state;
	assert.equal(atBottomRes.newPartnerCount, 1);
	assert.equal(state.unreadCount, 0);

	// Scrolled up: rapid burst of 3 partner messages increments to 3
	const scrolledUpRes = reconcileMessages(
		state,
		[
			msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'),
			msg('m2', PARTNER, '2026-01-01T10:01:00.000Z'),
			msg('m3', PARTNER, '2026-01-01T10:02:00.000Z'),
			msg('m4', PARTNER, '2026-01-01T10:03:00.000Z'),
			msg('m5', PARTNER, '2026-01-01T10:04:00.000Z'),
		],
		{ loading: false, currentUserId: ME, atBottom: false }
	);
	state = scrolledUpRes.state;
	assert.equal(scrolledUpRes.newPartnerCount, 3);
	assert.equal(state.unreadCount, 3);
});

test('own optimistic messages and messageSent from another tab never count and reset unreadCount', () => {
	let state = reconcileMessages(createUnreadTrackerState(), [msg('m1', PARTNER, '2026-01-01T10:00:00.000Z')], {
		loading: false,
		currentUserId: ME,
		atBottom: true,
	}).state;

	// Two partner messages arrive while scrolled up
	state = reconcileMessages(
		state,
		[
			msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'),
			msg('m2', PARTNER, '2026-01-01T10:01:00.000Z'),
			msg('m3', PARTNER, '2026-01-01T10:02:00.000Z'),
		],
		{ loading: false, currentUserId: ME, atBottom: false }
	).state;
	assert.equal(state.unreadCount, 2);

	// Own optimistic message (or messageSent from another tab) arrives
	const ownRes = reconcileMessages(
		state,
		[
			msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'),
			msg('m2', PARTNER, '2026-01-01T10:01:00.000Z'),
			msg('m3', PARTNER, '2026-01-01T10:02:00.000Z'),
			msg('m4', ME, '2026-01-01T10:03:00.000Z', 'sending'),
		],
		{ loading: false, currentUserId: ME, atBottom: false }
	);
	assert.equal(ownRes.hasNewOwnMessage, true);
	assert.equal(ownRes.newPartnerCount, 0);
	assert.equal(ownRes.state.unreadCount, 0);
});

test('duplicate IDs, status updates, retries, and older prepended messages do not increment count', () => {
	const base = [
		msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'),
		msg('m2', ME, '2026-01-01T10:01:00.000Z', 'sending'),
	];
	let state = reconcileMessages(createUnreadTrackerState(), base, {
		loading: false,
		currentUserId: ME,
		atBottom: false,
	}).state;

	// One new partner message arrives while scrolled up
	const withNew = [...base, msg('m3', PARTNER, '2026-01-01T10:02:00.000Z')];
	state = reconcileMessages(state, withNew, { loading: false, currentUserId: ME, atBottom: false }).state;
	assert.equal(state.unreadCount, 1);

	// Status-only updates (sent -> delivered -> read, retry failed -> sending) + duplicate m3
	const statusUpdated = [
		msg('m1', PARTNER, '2026-01-01T10:00:00.000Z', 'read'),
		msg('m2', ME, '2026-01-01T10:01:00.000Z', 'read'),
		msg('m3', PARTNER, '2026-01-01T10:02:00.000Z'),
	];
	const statusRes = reconcileMessages(state, statusUpdated, { loading: false, currentUserId: ME, atBottom: false });
	state = statusRes.state;
	assert.equal(statusRes.newPartnerCount, 0);
	assert.equal(statusRes.hasNewOwnMessage, false);
	assert.equal(state.unreadCount, 1);

	// Older historical message prepended before m1
	const withOlder = [msg('m0', PARTNER, '2026-01-01T09:59:00.000Z'), ...statusUpdated];
	const olderRes = reconcileMessages(state, withOlder, { loading: false, currentUserId: ME, atBottom: false });
	assert.equal(olderRes.newPartnerCount, 0);
	assert.equal(olderRes.state.unreadCount, 1);
});

test('partner message still counts when an optimistic message has client clock skew ahead of server', () => {
	let state = reconcileMessages(
		createUnreadTrackerState(),
		[msg('m1', ME, '2026-01-01T10:05:00.000Z', 'sending')],
		{ loading: false, currentUserId: ME, atBottom: false }
	).state;

	const res = reconcileMessages(
		state,
		[
			msg('m2', PARTNER, '2026-01-01T10:03:00.000Z', 'sent'),
			msg('m1', ME, '2026-01-01T10:05:00.000Z', 'sending'),
		],
		{ loading: false, currentUserId: ME, atBottom: false }
	);
	assert.equal(res.newPartnerCount, 1);
	assert.equal(res.state.unreadCount, 1);
});

test('resetUnreadCount clears unreadCount while retaining seenIds', () => {
	let state = reconcileMessages(createUnreadTrackerState(), [msg('m1', PARTNER, '2026-01-01T10:00:00.000Z')], {
		loading: false,
		currentUserId: ME,
		atBottom: false,
	}).state;

	state = reconcileMessages(
		state,
		[msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'), msg('m2', PARTNER, '2026-01-01T10:01:00.000Z')],
		{ loading: false, currentUserId: ME, atBottom: false }
	).state;
	assert.equal(state.unreadCount, 1);

	state = resetUnreadCount(state);
	assert.equal(state.unreadCount, 0);
	assert.equal(state.seenIds.has('m2'), true);

	// Re-reconciling the same messages after scrolling back up does not recount m2
	const afterReset = reconcileMessages(
		state,
		[msg('m1', PARTNER, '2026-01-01T10:00:00.000Z'), msg('m2', PARTNER, '2026-01-01T10:01:00.000Z')],
		{ loading: false, currentUserId: ME, atBottom: false }
	);
	assert.equal(afterReset.state.unreadCount, 0);
});
