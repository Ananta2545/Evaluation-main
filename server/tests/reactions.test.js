const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, a, b, c;
const messageId = '65f0000000000000000000a1';

const openChat = async (from, to) => (await t.api('POST', '/chats', { token: from.token, body: { userId: to.user._id } })).body.chat._id;
const emit = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
const react = (socket, emoji, extra = {}) => emit(socket, 'reactToMessage', { chatId, messageId, emoji, ...extra });
const stored = async (who = ann) => (await t.api('GET', `/messages/${chatId}`, { token: who.token })).body.messages[0];

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = await openChat(ann, bob);
	otherChatId = await openChat(ann, cat);
	[a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
	await emit(a, 'newMessage', { chatId, message: 'react to me', _id: messageId });
});
after(() => t.stop());

test('a reaction reaches both people live and is still there after a reload', async () => {
	const events = Promise.all([t.waitFor(a, 'messageReaction'), t.waitFor(b, 'messageReaction')]);
	assert.deepEqual(await react(b, '👍'), { ok: true });
	const [toAnn, toBob] = await events;
	const reactions = [{ user: bob.user._id, emoji: '👍' }];
	assert.deepEqual(toAnn, { chatId, messageId, reactions, reactionsVersion: 1 });
	assert.deepEqual(toBob, toAnn);
	assert.deepEqual((await stored()).reactions, reactions);
	assert.deepEqual((await stored(bob)).reactions, reactions);
});

test('one reaction per person: a new emoji replaces the old one, null removes it', async () => {
	await react(b, '❤️');
	assert.deepEqual((await stored()).reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	await react(a, '❤️');
	assert.equal((await stored()).reactions.length, 2);

	await react(b, null);
	assert.deepEqual((await stored()).reactions, [{ user: ann.user._id, emoji: '❤️' }]);
	await react(a, null);
	assert.deepEqual((await stored()).reactions, []);
});

test('simultaneous reactions from two tabs leave exactly one, and the version counts every change', async () => {
	const secondTab = await t.socketFor(bob.token);
	const { reactionsVersion } = await stored();
	await Promise.all(['👍', '😂', '😮', '😢'].map((emoji, i) => react(i % 2 ? secondTab : b, emoji)));
	const message = await stored();
	assert.equal(message.reactions.length, 1);
	assert.equal(message.reactionsVersion, reactionsVersion + 4);
	await react(b, null);
});

test('any single emoji is accepted, including joined ones, flags and skin tones', async () => {
	for (const emoji of ['👨‍👩‍👧‍👦', '🇮🇳', '👍🏽', '🫡']) assert.deepEqual(await react(b, emoji), { ok: true }, emoji);
	await react(b, null);
});

test('anything that is not exactly one emoji is refused and nothing is stored', async () => {
	for (const emoji of ['', 'hi', 'a', '1', '👍👍', '👍 ', '<img src=x>', 'x'.repeat(5000), 5, true, { $ne: null }, ['👍'], undefined]) {
		assert.equal((await react(b, emoji)).ok, false, JSON.stringify(emoji));
	}
	assert.deepEqual((await stored()).reactions, []);
});

test('an outsider cannot react, even by naming their own chat or a message from another chat', async () => {
	assert.deepEqual(await react(c, '👍'), { ok: false, error: 'Chat not found' });
	assert.deepEqual(await react(c, '👍', { chatId: otherChatId }), { ok: false, error: 'Message not found' });
	assert.deepEqual(await react(a, '👍', { chatId: otherChatId }), { ok: false, error: 'Message not found' });
	assert.deepEqual((await stored()).reactions, []);
});

test('bad ids and missing payloads are refused without crashing', async () => {
	assert.equal((await react(a, '👍', { messageId: 'nope' })).ok, false);
	assert.equal((await react(a, '👍', { messageId: '65f0000000000000000000ff' })).ok, false);
	assert.equal((await react(a, '👍', { chatId: { $ne: null } })).ok, false);
	assert.equal((await emit(a, 'reactToMessage', null)).ok, false);
	a.emit('reactToMessage'); // no payload, no ack
	assert.deepEqual(await react(a, '👍'), { ok: true });
	await react(a, null);
});

test('the outsider receives no reaction events, and reacting does not change unread counts or chat order', async () => {
	let leaked = 0;
	c.on('messageReaction', () => leaked++);
	const before = (await t.api('GET', '/chats', { token: bob.token })).body.chats[0];
	const delivered = t.waitFor(b, 'messageReaction');
	await react(a, '🙏');
	await delivered;
	const after = (await t.api('GET', '/chats', { token: bob.token })).body.chats[0];
	assert.equal(after.unreadCount, before.unreadCount);
	assert.equal(after.lastActivityAt, before.lastActivityAt);
	assert.equal(leaked, 0);
});
