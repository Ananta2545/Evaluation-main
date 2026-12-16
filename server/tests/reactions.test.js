const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chatRes.body.chat._id;

	const a = await t.socketFor(ann.token);
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: 'React to this!', _id: '65f000000000000000000101' });
	messageId = (await sent)._id;
});

after(() => t.stop());

test('reacting via socket updates both participants and extra tabs live, and persists across reload', async () => {
	const [a1, a2, b] = [await t.socketFor(ann.token), await t.socketFor(ann.token), await t.socketFor(bob.token)];

	const p1 = t.waitFor(a2, 'messageReaction');
	const p2 = t.waitFor(b, 'messageReaction');
	const ack = await new Promise((r) => a1.emit('reactMessage', { messageId, emoji: '👍' }, r));

	assert.equal(ack.ok, true);
	assert.equal(ack.reactions.length, 1);
	assert.equal(ack.reactions[0].emoji, '👍');
	assert.equal(ack.reactions[0].user, ann.user._id);

	const [tabEvent, bobEvent] = await Promise.all([p1, p2]);
	assert.equal(tabEvent.messageId, messageId);
	assert.equal(bobEvent.chatId, chatId);
	assert.deepEqual(bobEvent.reactions.map((r) => [r.user, r.emoji]), [[ann.user._id, '👍']]);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	const stored = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(stored.reactions.map((r) => [r.user, r.emoji]), [[ann.user._id, '👍']]);
});

test('changing and multi-user reacting keeps exactly one reaction per user per message', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	const changeEvent = t.waitFor(b, 'messageReaction');
	const changeAck = await new Promise((r) => a.emit('reactMessage', { messageId, emoji: '❤️' }, r));
	assert.equal(changeAck.ok, true);
	await changeEvent;

	const bobReactEvent = t.waitFor(a, 'messageReaction');
	const bobAck = await new Promise((r) => b.emit('reactMessage', { messageId, emoji: '❤️' }, r));
	assert.equal(bobAck.ok, true);
	const got = await bobReactEvent;

	assert.equal(got.reactions.length, 2);
	assert.deepEqual(
		got.reactions.map((r) => [r.user, r.emoji]).sort(),
		[
			[ann.user._id, '❤️'],
			[bob.user._id, '❤️'],
		].sort()
	);
});

test('concurrent reaction updates by the same user never store duplicate entries', async () => {
	const results = await Promise.all([
		t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: '😂' } }),
		t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: '😮' } }),
	]);
	assert.equal(results[0].status, 200);
	assert.equal(results[1].status, 200);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const stored = body.messages.find((m) => m._id === messageId);
	const annReactions = stored.reactions.filter((r) => r.user === ann.user._id);
	assert.equal(annReactions.length, 1);
	assert.equal(['😂', '😮'].includes(annReactions[0].emoji), true);
});

test('reactions can be removed via socket (null) and REST (DELETE) and broadcast live', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	const socketRemoval = t.waitFor(b, 'messageReaction');
	const ack = await new Promise((r) => a.emit('reactMessage', { messageId, emoji: null }, r));
	assert.equal(ack.ok, true);
	const removedPayload = await socketRemoval;
	assert.equal(removedPayload.reactions.some((r) => r.user === ann.user._id), false);

	const restUpdate = t.waitFor(b, 'messageReaction');
	const putRes = await t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: '🙏' } });
	assert.equal(putRes.status, 200);
	assert.equal((await restUpdate).reactions.some((r) => r.user === ann.user._id && r.emoji === '🙏'), true);

	const restRemoval = t.waitFor(b, 'messageReaction');
	const delRes = await t.api('DELETE', `/messages/${messageId}/reactions`, { token: ann.token });
	assert.equal(delRes.status, 200);
	const afterDelete = await restRemoval;
	assert.equal(afterDelete.reactions.some((r) => r.user === ann.user._id), false);
});

test('rejects unauthenticated requests, unsupported emojis, bad ids, and non-participants', async () => {
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { body: { emoji: '👍' } })).status, 401);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reactions`)).status, 401);

	const badEmojiRest = await t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: { emoji: 'not-allowed' } });
	assert.equal(badEmojiRest.status, 400);

	const missingEmojiRest = await t.api('PUT', `/messages/${messageId}/reactions`, { token: ann.token, body: {} });
	assert.equal(missingEmojiRest.status, 400);

	const badIdRest = await t.api('PUT', '/messages/invalid-id/reactions', { token: ann.token, body: { emoji: '👍' } });
	assert.equal(badIdRest.status, 400);

	const unknownIdRest = await t.api('PUT', '/messages/65f000000000000000000999/reactions', { token: ann.token, body: { emoji: '👍' } });
	assert.equal(unknownIdRest.status, 404);

	// Outsider Cat cannot react or delete reactions
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reactions`, { token: cat.token })).status, 404);

	const c = await t.socketFor(cat.token);
	const outsiderAck = await new Promise((r) => c.emit('reactMessage', { messageId, emoji: '👍' }, r));
	assert.equal(outsiderAck.ok, false);

	const a = await t.socketFor(ann.token);
	const badEmojiAck = await new Promise((r) => a.emit('reactMessage', { messageId, emoji: '<script>' }, r));
	assert.equal(badEmojiAck.ok, false);
	const missingKeyAck = await new Promise((r) => a.emit('reactMessage', { messageId }, r));
	assert.equal(missingKeyAck.ok, false);
	const nonObjectAck = await new Promise((r) => a.emit('reactMessage', null, r));
	assert.equal(nonObjectAck.ok, false);

	// Client cannot impersonate another user by passing user / userId
	const spoofRest = await t.api('PUT', `/messages/${messageId}/reactions`, {
		token: ann.token,
		body: { emoji: '👍', user: bob.user._id, userId: bob.user._id },
	});
	assert.equal(spoofRest.status, 200);
	assert.equal(spoofRest.body.reactions.find((r) => r.user === ann.user._id)?.emoji, '👍');
	assert.equal(spoofRest.body.reactions.find((r) => r.user === bob.user._id)?.emoji, '❤️');

	const spoofSocket = await new Promise((r) =>
		a.emit('reactMessage', { messageId, emoji: null, user: bob.user._id, userId: bob.user._id }, r)
	);
	assert.equal(spoofSocket.ok, true);
	assert.equal(spoofSocket.reactions.some((r) => r.user === ann.user._id), false);
	assert.equal(spoofSocket.reactions.find((r) => r.user === bob.user._id)?.emoji, '❤️');
});
