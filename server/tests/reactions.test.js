const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

const storedMessage = async (token, id = messageId) => {
	const { body } = await t.api('GET', `/messages/${chatId}`, { token });
	return body.messages.find((m) => m._id === id);
};

before(async () => {
	t = await startTestServer();
	ann = await t.register('Ann');
	bob = await t.register('Bob');
	cat = await t.register('Cat');
	const opened = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = opened.body.chat._id;

	const a = await t.socketFor(ann.token);
	const b = await t.socketFor(bob.token);
	const received = t.waitFor(b, 'newMessageReceived');
	const sent = await emitAck(a, 'newMessage', { chatId, message: 'hello reactions', _id: '65f0000000000000000000a1' });
	assert.equal(sent.ok, true);
	const msg = await received;
	messageId = msg._id;
	assert.deepEqual(msg.reactions, []);
});
after(() => t.stop());

test('a reaction is saved and reaches both people live', async () => {
	const a = await t.socketFor(ann.token);
	const b = await t.socketFor(bob.token);
	const onAnn = t.waitFor(a, 'messageReactions');
	const onBob = t.waitFor(b, 'messageReactions');
	const ack = await emitAck(b, 'reactToMessage', { chatId, messageId, emoji: '👍' });
	assert.equal(ack.ok, true);
	assert.deepEqual(ack.reactions, [{ user: bob.user._id, emoji: '👍' }]);

	const [toAnn, toBob] = await Promise.all([onAnn, onBob]);
	const expected = { chatId, messageId, reactions: [{ user: bob.user._id, emoji: '👍' }], version: ack.version };
	assert.deepEqual(toAnn, expected);
	assert.deepEqual(toBob, expected);
});

test('a reaction can be changed, added by the other person, and removed', async () => {
	const a = await t.socketFor(ann.token);
	const b = await t.socketFor(bob.token);

	const changed = t.waitFor(a, 'messageReactions');
	const changeAck = await emitAck(b, 'reactToMessage', { chatId, messageId, emoji: '❤️' });
	assert.equal(changeAck.ok, true);
	assert.deepEqual((await changed).reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	const added = t.waitFor(b, 'messageReactions');
	const addAck = await emitAck(a, 'reactToMessage', { chatId, messageId, emoji: '😂' });
	assert.equal(addAck.ok, true);
	const two = [{ user: bob.user._id, emoji: '❤️' }, { user: ann.user._id, emoji: '😂' }];
	assert.deepEqual((await added).reactions, two);

	const removed = t.waitFor(a, 'messageReactions');
	const removeAck = await emitAck(a, 'reactToMessage', { chatId, messageId, emoji: null });
	assert.equal(removeAck.ok, true);
	assert.deepEqual(removeAck.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual((await removed).reactions, [{ user: bob.user._id, emoji: '❤️' }]);
});

test('reactions survive a reload and are included when older pages load', async () => {
	const a = await t.socketFor(ann.token);
	const newer = await emitAck(a, 'newMessage', { chatId, message: 'newer message' });
	assert.equal(newer.ok, true);

	const latest = (await t.api('GET', `/messages/${chatId}?limit=1`, { token: bob.token })).body;
	assert.equal(latest.messages[0].content, 'newer message');
	assert.notEqual(latest.messages[0]._id, messageId);

	const older = (await t.api('GET', `/messages/${chatId}?limit=1&before=${latest.messages[0]._id}`, { token: bob.token })).body;
	const stored = older.messages.find((m) => m._id === messageId);
	assert.deepEqual(stored.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual((await storedMessage(ann.token)).reactions, stored.reactions);
});

test('two tabs reacting at once still leave one reaction per person', async () => {
	const b1 = await t.socketFor(bob.token);
	const b2 = await t.socketFor(bob.token);
	const [first, second] = await Promise.all([
		emitAck(b1, 'reactToMessage', { chatId, messageId, emoji: '👍' }),
		emitAck(b2, 'reactToMessage', { chatId, messageId, emoji: '😮' }),
	]);
	assert.equal(first.ok, true);
	assert.equal(second.ok, true);

	const stored = await storedMessage(bob.token);
	const bobReactions = stored.reactions.filter((r) => r.user === bob.user._id);
	assert.equal(bobReactions.length, 1);
	assert.ok(['👍', '😮'].includes(bobReactions[0].emoji));
	assert.equal(stored.reactions.length, 1); // Ann removed hers in the previous test
});

test('non-participants are refused, bad input is rejected, and nothing leaks live', async () => {
	const storedBefore = await storedMessage(ann.token);
	const a = await t.socketFor(ann.token);
	const b = await t.socketFor(bob.token);
	const c = await t.socketFor(cat.token);

	const leaked = new Promise((resolve) => {
		const onReaction = (payload) => {
			clearTimeout(timer);
			resolve(payload);
		};
		const timer = setTimeout(() => {
			a.off('messageReactions', onReaction);
			resolve(null);
		}, 200);
		a.once('messageReactions', onReaction);
	});

	const outsider = await emitAck(c, 'reactToMessage', { chatId, messageId, emoji: '👍' });
	assert.equal(outsider.ok, false);
	assert.equal(outsider.error, 'Chat not found');
	const invalidEmoji = await emitAck(b, 'reactToMessage', { chatId, messageId, emoji: '💩' });
	assert.equal(invalidEmoji.ok, false);
	assert.equal(invalidEmoji.error, 'Invalid reaction');
	const missingEmoji = await emitAck(b, 'reactToMessage', { chatId, messageId });
	assert.equal(missingEmoji.ok, false);
	assert.equal(await leaked, null);

	const invalidId = await emitAck(b, 'reactToMessage', { chatId, messageId: 'not-an-id', emoji: '👍' });
	assert.equal(invalidId.ok, false);
	const unknownId = await emitAck(b, 'reactToMessage', { chatId, messageId: '65f0000000000000000000ff', emoji: '👍' });
	assert.equal(unknownId.ok, false);

	// A message from a chat the caller is in, but not this chat, cannot be touched through this chat
	const otherChat = (await t.api('POST', '/chats', { token: cat.token, body: { userId: ann.user._id } })).body.chat._id;
	const sent = await emitAck(c, 'newMessage', { chatId: otherChat, message: 'cat chat', _id: '65f0000000000000000000a2' });
	assert.equal(sent.ok, true);
	const crossChat = await emitAck(b, 'reactToMessage', { chatId, messageId: '65f0000000000000000000a2', emoji: '👍' });
	assert.equal(crossChat.ok, false);
	assert.equal(crossChat.error, 'Message not found');
	const catMessages = (await t.api('GET', `/messages/${otherChat}`, { token: cat.token })).body.messages;
	assert.deepEqual(catMessages.find((m) => m._id === '65f0000000000000000000a2').reactions, []);

	assert.deepEqual((await storedMessage(ann.token)).reactions, storedBefore.reactions);
});
