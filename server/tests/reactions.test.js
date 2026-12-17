const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId, otherChatMessageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	const otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f000000000000000000101';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to this', _id: messageId }, r));
	const otherId = '65f000000000000000000102';
	await new Promise((r) => a.emit('newMessage', { chatId: otherChatId, message: 'other chat', _id: otherId }, r));
	otherChatMessageId = otherId;
});

after(() => t.stop());

test('a user adds their first reaction and it loads with messages', async () => {
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '👍' } });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.message.reactions, [{ user: ann.user._id, emoji: '👍' }]);
	assert.deepEqual(res.body.message.reactionCounts, { '👍': 1 });

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const found = body.messages.find((m) => m._id === messageId);
	assert.deepEqual(found.reactions, [{ user: ann.user._id, emoji: '👍' }]);
	assert.deepEqual(found.reactionCounts, { '👍': 1 });
});

test('a user changes their reaction without duplicating it', async () => {
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '🙏' } });
	assert.equal(res.status, 200);
	assert.equal(res.body.message.reactions.length, 1);
	assert.deepEqual(res.body.message.reactions, [{ user: ann.user._id, emoji: '🙏' }]);
});

test('two users can pick the same emoji and the count is correct', async () => {
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: bob.token, body: { emoji: '🙏' } });
	assert.equal(res.status, 200);
	assert.equal(res.body.message.reactions.length, 2);
	assert.deepEqual(res.body.message.reactionCounts, { '🙏': 2 });
});

test('repeating the same reaction is idempotent', async () => {
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: bob.token, body: { emoji: '🙏' } });
	assert.equal(res.status, 200);
	assert.equal(res.body.message.reactions.filter((r) => r.user === bob.user._id).length, 1);
	assert.deepEqual(res.body.message.reactionCounts, { '🙏': 2 });
});

test('a reaction broadcasts live to both participants', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const onA = t.waitFor(a, 'message_reaction');
	const onB = t.waitFor(b, 'message_reaction');
	await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '❤️' } });
	const [gotA, gotB] = await Promise.all([onA, onB]);
	for (const got of [gotA, gotB]) {
		assert.equal(got.chatId, chatId);
		assert.equal(got.messageId, messageId);
		assert.deepEqual(got.reactionCounts, { '❤️': 1, '🙏': 1 });
	}
	// back to a shared emoji for the removal test below
	await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '🙏' } });
});

test('a user removes their reaction and the other keeps theirs', async () => {
	const res = await t.api('DELETE', `/messages/${messageId}/reaction`, { token: ann.token });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.message.reactions, [{ user: bob.user._id, emoji: '🙏' }]);
	assert.deepEqual(res.body.message.reactionCounts, { '🙏': 1 });

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.deepEqual(body.messages.find((m) => m._id === messageId).reactionCounts, { '🙏': 1 });
});

test('removing a reaction that is not there is a no-op', async () => {
	const res = await t.api('DELETE', `/messages/${messageId}/reaction`, { token: ann.token });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.message.reactions, [{ user: bob.user._id, emoji: '🙏' }]);
});

test('emojis beyond the six quick picks are accepted', async () => {
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '🎉' } });
	assert.equal(res.status, 200);
	assert.deepEqual(
		res.body.message.reactions.find((r) => r.user === ann.user._id),
		{ user: ann.user._id, emoji: '🎉' }
	);
	assert.equal(res.body.message.reactionCounts['🎉'], 1);
	// other participants keep their reactions; ann switches back
	await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '🙏' } });
});

test('invalid emoji values and malformed ids are rejected', async () => {
	for (const body of [{ emoji: 'not-an-emoji' }, { emoji: '' }, {}, { emoji: 'abc' }, { emoji: '👍👍👍👍👍👍👍👍👍' }]) {
		assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body })).status, 400);
	}
	assert.equal((await t.api('PUT', '/messages/not-an-id/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 400);
	assert.equal((await t.api('DELETE', '/messages/not-an-id/reaction', { token: ann.token })).status, 400);
});

test('missing messages are 404', async () => {
	assert.equal((await t.api('PUT', '/messages/65f000000000000000000199/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 404);
});

test('unauthenticated users cannot react', async () => {
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { body: { emoji: '👍' } })).status, 401);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`)).status, 401);
});

test('outsiders cannot react to a chat they are not in', async () => {
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`, { token: cat.token })).status, 404);
});

test('a message in one conversation cannot be touched from another', async () => {
	// bob is not in ann+cat's chat, ann is: bob's reaction there must fail, cat's outsider reaction to the first chat fails too
	assert.equal((await t.api('PUT', `/messages/${otherChatMessageId}/reaction`, { token: bob.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
});
