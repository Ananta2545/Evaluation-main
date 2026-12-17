const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const { body } = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = body.chat._id;
	const a = await t.socketFor(ann.token);
	messageId = '65f0000000000000000000aa';
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: 'react to me', _id: messageId });
	await sent;
});
after(() => t.stop());

const react = (token, emoji, chat = chatId, msg = messageId) =>
	t.api('PUT', `/messages/${chat}/${msg}/reaction`, { token, body: { emoji } });

test('react, change and remove: one reaction per person, counts stay honest', async () => {
	let res = await react(bob.token, '❤️');
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	res = await react(ann.token, '❤️');
	assert.equal(res.body.reactions.length, 2);

	// Changing replaces, never stacks
	res = await react(bob.token, '😂');
	assert.equal(res.body.reactions.length, 2);
	assert.equal(res.body.reactions.find((r) => r.user === bob.user._id).emoji, '😂');

	// Removing clears only mine
	res = await react(bob.token, null);
	assert.deepEqual(res.body.reactions, [{ user: ann.user._id, emoji: '❤️' }]);
});

test('reactions survive a reload (they come back with the message list)', async () => {
	await react(bob.token, '👍');
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const msg = body.messages.find((m) => m._id === messageId);
	assert.equal(msg.reactions.length, 2);
	assert.ok(msg.reactions.some((r) => r.user === bob.user._id && r.emoji === '👍'));
});

test('a stranger cannot react, and cannot even see the chat exists', async () => {
	const res = await react(cat.token, '❤️');
	assert.equal(res.status, 404);
});

test('only the allowed emoji set is accepted', async () => {
	assert.equal((await react(bob.token, '🔥')).status, 400);
	assert.equal((await react(bob.token, 'hello')).status, 400);
	assert.equal((await react(bob.token, '❤️'.repeat(50))).status, 400);
});

test('reacting to a message from another chat is refused', async () => {
	const { body } = await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } });
	const res = await react(ann.token, '❤️', body.chat._id, messageId);
	assert.equal(res.status, 404);
});

test('the other person hears about it live over the socket', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const heard = t.waitFor(a, 'messageReaction');
	const ack = await new Promise((resolve) =>
		b.emit('reactToMessage', { chatId, messageId, emoji: '😮' }, resolve)
	);
	assert.equal(ack.ok, true);
	const event = await heard;
	assert.equal(event.chatId, chatId);
	assert.equal(event.messageId, messageId);
	assert.ok(event.reactions.some((r) => r.user === bob.user._id && r.emoji === '😮'));

	// A stranger's socket gets a refusal, not a silent success
	const c = await t.socketFor(cat.token);
	const refused = await new Promise((resolve) =>
		c.emit('reactToMessage', { chatId, messageId, emoji: '❤️' }, resolve)
	);
	assert.equal(refused.ok, false);
});
