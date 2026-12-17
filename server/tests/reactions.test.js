const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;
const messageId = '65f000000000000000000099';

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chatRes.body.chat._id;

	const a = await t.socketFor(ann.token);
	await new Promise((resolve) => {
		a.emit('newMessage', { chatId, message: 'React to this!', _id: messageId }, (ack) => {
			assert.equal(ack.ok, true);
			resolve();
		});
	});
});

after(() => t?.stop());

test('participants can add, replace, and toggle off reactions live and after reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Bob adds ❤️ via socket -> both Ann and Bob get messageReaction
	const evA1 = t.waitFor(a, 'messageReaction');
	const evB1 = t.waitFor(b, 'messageReaction');
	const ack1 = await new Promise((r) => b.emit('reactMessage', { chatId, messageId, emoji: '❤️' }, r));
	assert.equal(ack1.ok, true);
	const [gotA1, gotB1] = await Promise.all([evA1, evB1]);
	assert.equal(gotA1.messageId, messageId);
	assert.deepEqual(gotA1.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual(gotB1.reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	// Bob changes ❤️ to 👍 -> still 1 reaction for Bob
	const evA2 = t.waitFor(a, 'messageReaction');
	const ack2 = await new Promise((r) => b.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack2.ok, true);
	const gotA2 = await evA2;
	assert.deepEqual(gotA2.reactions, [{ user: bob.user._id, emoji: '👍' }]);

	// Ann also reacts 👍 via REST -> 2 reactions total, persisted in GET /messages/:chatId
	const evB3 = t.waitFor(b, 'messageReaction');
	const restAdd = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '👍' } });
	assert.equal(restAdd.status, 200);
	assert.equal(restAdd.body.reactions.length, 2);
	await evB3;

	const reloaded = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	const msg = reloaded.body.messages.find((m) => m._id === messageId);
	assert.equal(msg.reactions.length, 2);

	// Bob clicks 👍 again -> Bob's reaction is removed, Ann's remains
	const ack3 = await new Promise((r) => b.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack3.ok, true);
	assert.deepEqual(ack3.reactions, [{ user: ann.user._id, emoji: '👍' }]);
});

test('outsiders, unauthenticated callers, and invalid inputs are rejected', async () => {
	const c = await t.socketFor(cat.token);

	const outsiderSock = await new Promise((r) => c.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(outsiderSock.ok, false);

	const outsiderRest = await t.api('PUT', `/messages/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } });
	assert.equal(outsiderRest.status, 404);

	const noAuth = await t.api('PUT', `/messages/${messageId}/reaction`, { body: { emoji: '👍' } });
	assert.equal(noAuth.status, 401);

	const badEmoji = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: 'invalid' } });
	assert.equal(badEmoji.status, 400);

	const badId = await t.api('PUT', '/messages/not-an-id/reaction', { token: ann.token, body: { emoji: '👍' } });
	assert.equal(badId.status, 400);
});
