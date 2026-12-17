const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const res = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = res.body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f000000000000000000101';
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to me', _id: messageId }, r));
	assert.equal(ack.ok, true);
});

after(() => t.stop());

test('reactions add, change, toggle off live for both users and persist across reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Ann adds 👍
	const bGot1 = t.waitFor(b, 'messageReaction');
	const aGot1 = t.waitFor(a, 'messageReaction');
	const ack1 = await new Promise((r) => a.emit('reactToMessage', { messageId, emoji: '👍' }, r));
	assert.equal(ack1.ok, true);
	const [evA1, evB1] = await Promise.all([aGot1, bGot1]);
	assert.equal(evA1.chatId, chatId);
	assert.equal(evA1.messageId, messageId);
	assert.deepEqual(evA1.reactions, [{ user: ann.user._id, emoji: '👍' }]);
	assert.deepEqual(evB1.reactions, evA1.reactions);

	// Bob also reacts with 👍
	const aGot2 = t.waitFor(a, 'messageReaction');
	const ack2 = await new Promise((r) => b.emit('reactToMessage', { messageId, emoji: '👍' }, r));
	assert.equal(ack2.ok, true);
	assert.equal((await aGot2).reactions.length, 2);

	// Ann changes her reaction to ❤️ (still one reaction per person)
	const bGot3 = t.waitFor(b, 'messageReaction');
	const ack3 = await new Promise((r) => a.emit('reactToMessage', { messageId, emoji: '❤️' }, r));
	assert.equal(ack3.ok, true);
	const evB3 = await bGot3;
	assert.deepEqual(evB3.reactions, [
		{ user: ann.user._id, emoji: '❤️' },
		{ user: bob.user._id, emoji: '👍' },
	]);

	// Ann clicks ❤️ again -> removed
	const bGot4 = t.waitFor(b, 'messageReaction');
	const ack4 = await new Promise((r) => a.emit('reactToMessage', { messageId, emoji: '❤️' }, r));
	assert.equal(ack4.ok, true);
	assert.deepEqual((await bGot4).reactions, [{ user: bob.user._id, emoji: '👍' }]);

	// Reload via REST returns persisted reactions
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const msg = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(msg.reactions, [{ user: bob.user._id, emoji: '👍' }]);
});

test('REST reaction endpoint updates and broadcasts live', async () => {
	const a = await t.socketFor(ann.token);
	const aGot = t.waitFor(a, 'messageReaction');
	const res = await t.api('PUT', `/messages/${messageId}/reactions`, { token: bob.token, body: { emoji: '😂' } });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.reactions, [{ user: bob.user._id, emoji: '😂' }]);
	assert.deepEqual((await aGot).reactions, [{ user: bob.user._id, emoji: '😂' }]);
});

test('outsiders, unauthenticated callers, and invalid inputs are refused', async () => {
	// Unauthenticated
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { body: { emoji: '👍' } })).status, 401);

	// Outsider via REST and socket
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	const c = await t.socketFor(cat.token);
	const cAck = await new Promise((r) => c.emit('reactToMessage', { messageId, emoji: '👍' }, r));
	assert.equal(cAck.ok, false);

	// Invalid message id / unknown message id
	assert.equal((await t.api('PUT', '/messages/not-an-id/reactions', { token: ann.token, body: { emoji: '👍' } })).status, 400);
	assert.equal((await t.api('PUT', '/messages/65f000000000000000000999/reactions', { token: ann.token, body: { emoji: '👍' } })).status, 404);

	// Empty or over-long emoji
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: '   ' } })).status, 400);
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: 'x'.repeat(17) } })).status, 400);
	const a = await t.socketFor(ann.token);
	const emptyAck = await new Promise((r) => a.emit('reactToMessage', { messageId, emoji: '' }, r));
	assert.equal(emptyAck.ok, false);
});
