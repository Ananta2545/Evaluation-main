const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, messageId, otherMessageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f000000000000000000101';
	otherMessageId = '65f000000000000000000102';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'React to me!', _id: messageId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId: otherChatId, message: 'Separate chat', _id: otherMessageId }, r));
});

after(() => t.stop());

test('reactions add, change, toggle off live for both users and persist on reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Ann adds 👍
	const aAdd = t.waitFor(a, 'messageReaction');
	const bAdd = t.waitFor(b, 'messageReaction');
	const ack1 = await new Promise((r) => a.emit('message_reaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack1.ok, true);
	const [evtA1, evtB1] = await Promise.all([aAdd, bAdd]);
	assert.deepEqual(evtA1, { chatId, messageId, reactions: [{ user: ann.user._id, emoji: '👍' }] });
	assert.deepEqual(evtB1, evtA1);

	// Bob also adds 👍
	const bAdd2 = t.waitFor(a, 'messageReaction');
	const ack2 = await new Promise((r) => b.emit('message_reaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack2.ok, true);
	assert.deepEqual((await bAdd2).reactions, [
		{ user: ann.user._id, emoji: '👍' },
		{ user: bob.user._id, emoji: '👍' },
	]);

	// Ann changes her reaction to ❤️ (still only one reaction for Ann)
	const bChange = t.waitFor(b, 'messageReaction');
	const ack3 = await new Promise((r) => a.emit('message_reaction', { chatId, messageId, emoji: '❤️' }, r));
	assert.equal(ack3.ok, true);
	assert.deepEqual((await bChange).reactions, [
		{ user: bob.user._id, emoji: '👍' },
		{ user: ann.user._id, emoji: '❤️' },
	]);

	// Ann clicks ❤️ again -> removed
	const bToggle = t.waitFor(b, 'messageReaction');
	const ack4 = await new Promise((r) => a.emit('message_reaction', { chatId, messageId, emoji: '❤️' }, r));
	assert.equal(ack4.ok, true);
	assert.deepEqual((await bToggle).reactions, [{ user: bob.user._id, emoji: '👍' }]);

	// Reload via REST returns persisted reaction
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const saved = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(saved.reactions, [{ user: bob.user._id, emoji: '👍' }]);
});

test('REST reaction endpoint updates, removes with null, and broadcasts live', async () => {
	const a = await t.socketFor(ann.token);
	const liveChange = t.waitFor(a, 'messageReaction');
	const res1 = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
		token: bob.token,
		body: { emoji: '😂' },
	});
	assert.equal(res1.status, 200);
	assert.deepEqual(res1.body.reactions, [{ user: bob.user._id, emoji: '😂' }]);
	assert.deepEqual((await liveChange).reactions, [{ user: bob.user._id, emoji: '😂' }]);

	const liveClear = t.waitFor(a, 'messageReaction');
	const res2 = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
		token: bob.token,
		body: { emoji: null },
	});
	assert.equal(res2.status, 200);
	assert.deepEqual(res2.body.reactions, []);
	assert.deepEqual((await liveClear).reactions, []);
});

test('outsiders, cross-chat message ids, and invalid emojis are rejected', async () => {
	const unauth = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, { body: { emoji: '👍' } });
	assert.equal(unauth.status, 401);

	const outsiderRest = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
		token: cat.token,
		body: { emoji: '👍' },
	});
	assert.equal(outsiderRest.status, 404);

	const c = await t.socketFor(cat.token);
	const outsiderSock = await new Promise((r) => c.emit('message_reaction', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(outsiderSock.ok, false);

	const crossChat = await t.api('PUT', `/messages/${chatId}/${otherMessageId}/reaction`, {
		token: ann.token,
		body: { emoji: '👍' },
	});
	assert.equal(crossChat.status, 404);

	const badMsgId = await t.api('PUT', `/messages/${chatId}/not-an-id/reaction`, {
		token: ann.token,
		body: { emoji: '👍' },
	});
	assert.equal(badMsgId.status, 400);

	for (const badEmoji of ['hello', '<script>', 'x'.repeat(40), 123]) {
		const res = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
			token: ann.token,
			body: { emoji: badEmoji },
		});
		assert.equal(res.status, 400);
	}
});
