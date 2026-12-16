const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, messageId, a, b;

const react = (socket, payload) => new Promise((r) => socket.emit('reactToMessage', payload, r));
const messageOf = async (token) => (await t.api('GET', `/messages/${chatId}`, { token })).body.messages.find((m) => m._id === messageId);

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: cat.token, body: { userId: bob.user._id } })).body.chat._id;
	[a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	messageId = '65f0000000000000000000a1';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to me', _id: messageId }, r));
});
after(() => t.stop());

test('a new message has no reactions', async () => {
	assert.deepEqual((await messageOf(ann.token)).reactions, []);
});

test('a reaction reaches both people live and survives a reload', async () => {
	const toAnn = t.waitFor(a, 'messageReactions');
	const toBob = t.waitFor(b, 'messageReactions');
	const ack = await react(b, { chatId, messageId, emoji: '👍' });
	const expected = { chatId, messageId, reactions: [{ user: bob.user._id, emoji: '👍' }] };
	assert.deepEqual(ack, { ok: true, reactions: expected.reactions });
	assert.deepEqual(await toAnn, expected);
	assert.deepEqual(await toBob, expected); // the reactor's other tabs stay in step too
	assert.deepEqual((await messageOf(ann.token)).reactions, expected.reactions);
});

test('one reaction per person: a new emoji replaces the old one, and both people can react', async () => {
	await react(b, { chatId, messageId, emoji: '❤️' });
	await react(b, { chatId, messageId, emoji: '❤️' });
	const ack = await react(a, { chatId, messageId, emoji: '😂' });
	assert.deepEqual(ack.reactions, [
		{ user: bob.user._id, emoji: '❤️' },
		{ user: ann.user._id, emoji: '😂' },
	]);
});

test('quick taps from two tabs still leave one reaction per person', async () => {
	const b2 = await t.socketFor(bob.token);
	await Promise.all([react(b, { chatId, messageId, emoji: '😮' }), react(b2, { chatId, messageId, emoji: '😢' }), react(b, { chatId, messageId, emoji: '🙏' })]);
	const mine = (await messageOf(bob.token)).reactions.filter((r) => r.user === bob.user._id);
	assert.equal(mine.length, 1);
});

test('emoji null removes my reaction only', async () => {
	const live = t.waitFor(a, 'messageReactions');
	const ack = await react(b, { chatId, messageId, emoji: null });
	assert.deepEqual(ack.reactions, [{ user: ann.user._id, emoji: '😂' }]);
	assert.deepEqual((await live).reactions, ack.reactions);
	assert.deepEqual((await messageOf(bob.token)).reactions, ack.reactions);
});

test('an emoji that is not in the list is refused', async () => {
	for (const emoji of ['🔥', '<script>', '', 42, ['👍']]) {
		const ack = await react(b, { chatId, messageId, emoji });
		assert.equal(ack.ok, false, `emoji ${JSON.stringify(emoji)} should be refused`);
	}
});

test('an outsider cannot react, and nobody is told', async () => {
	const c = await t.socketFor(cat.token);
	let leaked = false;
	a.once('messageReactions', () => (leaked = true));
	const ack = await react(c, { chatId, messageId, emoji: '👍' });
	assert.deepEqual(ack, { ok: false, error: 'Chat not found' });
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(leaked, false);
	assert.deepEqual((await messageOf(ann.token)).reactions, [{ user: ann.user._id, emoji: '😂' }]);
});

test('a message from another chat, a missing message or a bad id is refused', async () => {
	// Bob is in both chats, but the message belongs to the Ann-Bob chat only
	assert.deepEqual(await react(b, { chatId: otherChatId, messageId, emoji: '👍' }), { ok: false, error: 'Message not found' });
	assert.deepEqual(await react(b, { chatId, messageId: '65f0000000000000000000ff', emoji: '👍' }), { ok: false, error: 'Message not found' });
	assert.deepEqual(await react(b, { chatId, messageId: { $ne: null }, emoji: '👍' }), { ok: false, error: 'Invalid message id' });
	assert.deepEqual(await react(b, { chatId: 'nope', messageId, emoji: '👍' }), { ok: false, error: 'Chat not found' });
});

test('a reaction does not change ticks or the message itself', async () => {
	const m = await messageOf(ann.token);
	assert.equal(m.content, 'react to me');
	assert.equal(m.sender, ann.user._id);
	assert.equal(m.status, 'delivered'); // Bob was online when it arrived: unchanged by reacting
});
