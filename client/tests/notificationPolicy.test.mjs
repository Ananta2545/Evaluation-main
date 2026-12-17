import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxTitle, unreadTotal, shouldNotify, rememberMessage } from '../src/utils/notificationPolicy.mjs';

test('title sums unread messages rather than unread chats', () => {
  const count = unreadTotal([{ unreadCount: 2 }, { unreadCount: 1 }, {}]);
  assert.equal(count, 3);
  assert.equal(inboxTitle(count, 'Asha'), '(3) Vedaz Chat');
});
test('title resets when unread reaches zero', () => {
  assert.equal(inboxTitle(0), 'Vedaz Chat');
  assert.equal(inboxTitle(0, 'Asha'), 'Asha · Vedaz Chat');
});
const incoming = {permission:'granted', visibility:'hidden', senderId:'asha', ownId:'ben'};
test('hidden tab receives a notification with permission', () => assert.equal(shouldNotify(incoming), true));
test('visible tab does not receive a desktop notification', () => assert.equal(shouldNotify({...incoming,visibility:'visible'}), false));
test('disabled permission never sends a notification', () => {
  for (const permission of ['default','denied','unsupported']) assert.equal(shouldNotify({...incoming,permission}), false);
});
test('own and unauthenticated messages are ignored', () => {
  assert.equal(shouldNotify({...incoming,senderId:'ben'}), false);
  assert.equal(shouldNotify({...incoming,ownId:undefined}), false);
});
test('duplicate message IDs are ignored and history is bounded', () => {
  const seen = new Set();
  assert.equal(rememberMessage(seen,'m1',2),true);
  assert.equal(rememberMessage(seen,'m1',2),false);
  assert.equal(rememberMessage(seen,'m2',2),true);
  assert.equal(rememberMessage(seen,'m3',2),true);
  assert.deepEqual([...seen],['m2','m3']);
});

test('muting prevents native alerts without changing the unread title', () => {
  assert.equal(shouldNotify({...incoming, muted:true}), false);
  assert.equal(shouldNotify({...incoming, muted:false}), true);
  assert.equal(inboxTitle(unreadTotal([{unreadCount:3}])), '(3) Vedaz Chat');
});
