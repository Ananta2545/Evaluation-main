const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, a, b, c;
const msgId = '65f0000000000000000000a1';

const react = (socket, payload) => new Promise((r) => socket.emit('reactToMessage', payload, r));
const reactionsOf = async (token) => {
	const { body } = await t.api('GET', `/messages/${chatId}`, { token });
	return body.messages.find((m) => m._id === msgId).reactions;
};

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	[a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to me', _id: msgId }, r));
});
after(() => t.stop());

test('a reaction reaches both people live and survives a reload', async () => {
	const seen = t.waitFor(b, 'reactionUpdated');
	assert.equal((await react(a, { chatId, messageId: msgId, emoji: '👍' })).ok, true);
	assert.deepEqual(await seen, { chatId, messageId: msgId, reactions: [{ user: ann.user._id, emoji: '👍' }] });
	assert.deepEqual(await reactionsOf(bob.token), [{ user: ann.user._id, emoji: '👍' }]);
});

test('one reaction per person: it can be changed, and removed', async () => {
	await react(a, { chatId, messageId: msgId, emoji: '❤️' });
	assert.deepEqual(await reactionsOf(ann.token), [{ user: ann.user._id, emoji: '❤️' }]);

	await react(b, { chatId, messageId: msgId, emoji: '🙏' });
	assert.equal((await reactionsOf(ann.token)).length, 2);

	await react(a, { chatId, messageId: msgId, emoji: null });
	assert.deepEqual(await reactionsOf(ann.token), [{ user: bob.user._id, emoji: '🙏' }]);

	await react(b, { chatId, messageId: msgId, emoji: '🙏' }); // same emoji again removes it
	assert.deepEqual(await reactionsOf(ann.token), []);
});

test('an outsider cannot react', async () => {
	const res = await react(c, { chatId, messageId: msgId, emoji: '👍' });
	assert.equal(res.ok, false);
	assert.deepEqual(await reactionsOf(ann.token), []);
});

test('an emoji outside the allowed set is refused', async () => {
	assert.equal((await react(a, { chatId, messageId: msgId, emoji: '💩💩' })).ok, false);
	assert.deepEqual(await reactionsOf(ann.token), []);
});

test('a message that is unknown, or from another chat, is refused', async () => {
	assert.equal((await react(a, { chatId, messageId: '65f0000000000000000000ff', emoji: '👍' })).ok, false);
	assert.equal((await react(a, { chatId, messageId: 'not-an-id', emoji: '👍' })).ok, false);
	// the message is in the Ann-Bob chat, so reacting through the Ann-Cat chat must fail
	assert.equal((await react(a, { chatId: otherChatId, messageId: msgId, emoji: '👍' })).ok, false);
});