const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const created = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = created.body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f000000000000000000099';
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: 'React to this!', _id: messageId }, r));
	assert.equal(ack.ok, true);
});

after(() => t.stop());

test('reacting over socket reaches the other user and second tab, and persists across reload', async () => {
	const [a, b, b2] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(bob.token)];

	const annEvent = t.waitFor(a, 'messageReaction');
	const tab2Event = t.waitFor(b2, 'messageReaction');
	const ack = await new Promise((r) => b.emit('messageReaction', { chatId, messageId, emoji: '❤️' }, r));

	assert.equal(ack.ok, true);
	assert.deepEqual(ack.reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	const [forAnn, forTab2] = await Promise.all([annEvent, tab2Event]);
	assert.deepEqual(forAnn, { chatId, messageId, reactions: [{ user: bob.user._id, emoji: '❤️' }] });
	assert.deepEqual(forTab2, forAnn);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const saved = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(saved.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
});

test('one reaction per person: changeable, shareable, idempotent on repeat, and removable', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Bob changes ❤️ -> 😂
	const annChanged = t.waitFor(a, 'messageReaction');
	const changeAck = await new Promise((r) => b.emit('messageReaction', { chatId, messageId, emoji: '😂' }, r));
	assert.equal(changeAck.ok, true);
	assert.deepEqual(changeAck.reactions, [{ user: bob.user._id, emoji: '😂' }]);
	assert.deepEqual((await annChanged).reactions, [{ user: bob.user._id, emoji: '😂' }]);

	// Ann also reacts with 😂 via REST (and receives live event)
	const bobEvent = t.waitFor(b, 'messageReaction');
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '😂' } });
	assert.equal(res.status, 200);
	assert.equal(res.body.reactions.length, 2);
	assert.equal((await bobEvent).reactions.length, 2);

	// Repeating the same PUT does not duplicate Ann's reaction
	const repeat = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '😂' } });
	assert.equal(repeat.status, 200);
	assert.equal(repeat.body.reactions.length, 2);

	// Bob removes his reaction via socket (emoji: null)
	const removeAck = await new Promise((r) => b.emit('messageReaction', { chatId, messageId, emoji: null }, r));
	assert.equal(removeAck.ok, true);
	assert.deepEqual(removeAck.reactions, [{ user: ann.user._id, emoji: '😂' }]);

	// Ann removes hers via DELETE
	const del = await t.api('DELETE', `/messages/${messageId}/reaction`, { token: ann.token });
	assert.equal(del.status, 200);
	assert.deepEqual(del.body.reactions, []);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.deepEqual(body.messages.find((m) => m._id === messageId).reactions, []);
});

test('concurrent reactions from both participants do not overwrite each other', async () => {
	const [r1, r2] = await Promise.all([
		t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '👍🏽' } }),
		t.api('PUT', `/messages/${messageId}/reaction`, { token: bob.token, body: { emoji: '❤️‍🔥' } }),
	]);
	assert.equal(r1.status, 200);
	assert.equal(r2.status, 200);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const reactions = body.messages.find((m) => m._id === messageId).reactions;
	assert.equal(reactions.length, 2);
	assert.deepEqual(reactions.find((r) => r.user === ann.user._id), { user: ann.user._id, emoji: '👍🏽' });
	assert.deepEqual(reactions.find((r) => r.user === bob.user._id), { user: bob.user._id, emoji: '❤️‍🔥' });
});

test('security and validation: outsiders, cross-chat messages, unauthenticated users, and bad emojis are refused', async () => {
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { body: { emoji: '👍' } })).status, 401);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`)).status, 401);

	// Outsider cannot react via REST or socket
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`, { token: cat.token })).status, 404);

	const c = await t.socketFor(cat.token);
	const outsiderSocket = await new Promise((r) => c.emit('messageReaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(outsiderSocket.ok, false);

	// Cross-chat probe: Cat uses her own chatId with Bob, trying to react to Ann-Bob's messageId
	const catBob = await t.api('POST', '/chats', { token: cat.token, body: { userId: bob.user._id } });
	const crossChat = await new Promise((r) => c.emit('messageReaction', { chatId: catBob.body.chat._id, messageId, emoji: '👍' }, r));
	assert.equal(crossChat.ok, false);

	// Invalid inputs
	for (const badBody of [{}, { emoji: 123 }, { emoji: 'hello' }, { emoji: '   ' }, { emoji: '👍😂' }, { emoji: '1' }]) {
		const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: badBody });
		assert.equal(res.status, 400);
	}
	assert.equal((await t.api('PUT', '/messages/not-an-id/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 400);

	const a = await t.socketFor(ann.token);
	const badSocket = await new Promise((r) => a.emit('messageReaction', { chatId, messageId, emoji: 'not-emoji' }, r));
	assert.equal(badSocket.ok, false);
});
