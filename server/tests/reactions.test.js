const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chat = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chat.body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f000000000000000000099';
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: 'react to me', _id: messageId });
	await sent;
});

after(() => t.stop());

test('adding, changing, and toggling off a reaction syncs live to both users and persists', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// 1. Bob adds ❤️
	const bAdd = t.waitFor(b, 'messageReaction');
	const aAdd = t.waitFor(a, 'messageReaction');
	const ack1 = await new Promise((r) => b.emit('message_reaction', { chatId, messageId, emoji: '❤️' }, r));
	assert.equal(ack1.ok, true);
	const [evB, evA] = await Promise.all([bAdd, aAdd]);
	assert.deepEqual(evB.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual(evA.reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	// 2. Bob changes ❤️ -> 😂 (still 1 reaction for Bob)
	const aChange = t.waitFor(a, 'messageReaction');
	const ack2 = await new Promise((r) => b.emit('message_reaction', { chatId, messageId, emoji: '😂' }, r));
	assert.equal(ack2.ok, true);
	assert.deepEqual((await aChange).reactions, [{ user: bob.user._id, emoji: '😂' }]);

	// 3. Ann also reacts 👍 (both reactions present)
	const bAlso = t.waitFor(b, 'messageReaction');
	const ack3 = await new Promise((r) => a.emit('message_reaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack3.ok, true);
	assert.deepEqual((await bAlso).reactions, [
		{ user: bob.user._id, emoji: '😂' },
		{ user: ann.user._id, emoji: '👍' },
	]);

	// 4. Reload persistence check via REST
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const msg = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(msg.reactions, [
		{ user: bob.user._id, emoji: '😂' },
		{ user: ann.user._id, emoji: '👍' },
	]);

	// 5. Bob clicks 😂 again -> removed
	const aRemove = t.waitFor(a, 'messageReaction');
	const ack4 = await new Promise((r) => b.emit('message_reaction', { chatId, messageId, emoji: '😂' }, r));
	assert.equal(ack4.ok, true);
	assert.deepEqual((await aRemove).reactions, [{ user: ann.user._id, emoji: '👍' }]);
});

test('outsiders, unsupported emojis, and unknown messages are rejected', async () => {
	const [a, c] = [await t.socketFor(ann.token), await t.socketFor(cat.token)];

	const outsider = await new Promise((r) => c.emit('message_reaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(outsider.ok, false);

	const badEmoji = await new Promise((r) => a.emit('message_reaction', { chatId, messageId, emoji: '🚀' }, r));
	assert.equal(badEmoji.ok, false);

	const badMsg = await new Promise((r) => a.emit('message_reaction', { chatId, messageId: 'not-an-id', emoji: '👍' }, r));
	assert.equal(badMsg.ok, false);
});
