const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, a, b, tab, stranger, chatId, otherChat;
before(async () => {
	t = await startTestServer();
	ann = await t.register('Ann');
	bob = await t.register('Bob');
	const cat = await t.register('Cat');
	const chatWith = async (userId) => (await t.api('POST', '/chats', { token: ann.token, body: { userId } })).body.chat._id;
	chatId = await chatWith(bob.user._id);
	otherChat = await chatWith(cat.user._id);
	[a, b, tab, stranger] = await Promise.all([ann, bob, ann, cat].map(({ token }) => t.socketFor(token)));
});
after(() => t?.stop());

const send = async () => {
	const received = t.waitFor(b, 'newMessageReceived');
	a.emit('newMessage', { chatId, message: 'Hello' });
	return (await received)._id;
};
const react = (socket, messageId, emoji, extra = {}) =>
	socket.timeout(3000).emitWithAck('setReaction', { chatId, messageId, emoji, ...extra });
const reload = async (id, token) => {
	const { body } = await t.api('GET', '/messages/' + chatId, { token });
	return body.messages.find((m) => m._id === id);
};

test('both users and a second tab receive changes, replacements and removals persist', async () => {
	const id = await send();
	for (const emoji of ['👍', '👍', '❤️', null]) {
		const events = [a, b, tab].map((s) => t.waitFor(s, 'messageReactions'));
		assert.deepEqual(await react(b, id, emoji, { userId: ann.user._id }), { ok: true });
		const saved = await reload(id, ann.token);
		assert.deepEqual(saved.reactions, emoji ? [{ user: bob.user._id, emoji }] : []);
		for (const event of await Promise.all(events)) assert.deepEqual(event, saved);
	}
});

test('concurrent reactions keep both users, removing one preserves the other', async () => {
	const id = await send();
	const results = await Promise.all([react(a, id, '😂'), react(b, id, '😂')]);
	assert.ok(results.every((r) => r.ok));
	const msg = await reload(id, bob.token);
	assert.equal(msg.reactionVersion, 2);
	assert.deepEqual(msg.reactions.map((r) => r.emoji), ['😂', '😂']);
	assert.deepEqual(msg.reactions.map((r) => r.user).sort(), [ann.user._id, bob.user._id].sort());
	await react(a, id, null);
	assert.deepEqual((await reload(id, bob.token)).reactions, [{ user: bob.user._id, emoji: '😂' }]);
});

test('rejects strangers, cross-chat IDs, invalid inputs and cross-chat send retries', async () => {
	const id = await send();
	assert.equal((await react(stranger, id, '👍')).ok, false);
	assert.equal((await react(a, id, '👍', { chatId: otherChat })).ok, false);
	assert.equal((await react(a, 'bad', '👍')).ok, false);
	for (const emoji of ['bad', undefined, { $ne: null }]) assert.equal((await react(a, id, emoji)).ok, false);
	const retry = await a.timeout(3000).emitWithAck('newMessage', { chatId: otherChat, _id: id, message: 'retry' });
	assert.equal(retry.ok, false);
	assert.deepEqual((await reload(id, ann.token)).reactions, []);
});
