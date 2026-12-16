const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, cat, chatId;

// A valid 24-hex-character message id, different for every test
const idFor = (n) => '65f1' + String(n).padStart(20, '0');
// Sends a text message and resolves once the server has saved it (the ack)
const sendText = (socket, text, id) => new Promise((resolve) => socket.emit('newMessage', { chatId, message: text, _id: id }, resolve));
// Asks the server to edit a message and resolves with its ack { ok, error?, message? }
const edit = (socket, payload) => new Promise((resolve) => socket.emit('editMessage', { chatId, ...payload }, resolve));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
});
after(() => t.stop());

test('the sender edits a message: both people see it live, and it stays edited after a reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = idFor(1);
	await sendText(a, 'helo Bob', id);

	const seenByBob = t.waitFor(b, 'messageEdited');
	const seenByAnn = t.waitFor(a, 'messageEdited'); // Ann's other open apps must update too
	const ack = await edit(a, { messageId: id, content: '  hello Bob  ' });
	assert.equal(ack.ok, true);
	assert.equal(ack.message.content, 'hello Bob');
	assert.ok(ack.message.editedAt);

	const [got, echoed] = await Promise.all([seenByBob, seenByAnn]);
	assert.equal(got._id, id);
	assert.equal(got.content, 'hello Bob');
	assert.ok(got.editedAt);
	assert.equal(echoed.content, 'hello Bob');

	// "after a reload" = what the REST API returns
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	const stored = body.messages.find((m) => m._id === id);
	assert.equal(stored.content, 'hello Bob');
	assert.ok(stored.editedAt);
});

test('editing the last message updates the chat list preview', async () => {
	const a = await t.socketFor(ann.token);
	const id = idFor(2);
	await sendText(a, 'see you at 5', id);
	assert.equal((await edit(a, { messageId: id, content: 'see you at 6' })).ok, true);
	const list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list[0].lastMessage.content, 'see you at 6');
});

test('only the sender can edit: the other person and an outsider are refused', async () => {
	const [a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
	const id = idFor(3);
	await sendText(a, 'mine', id);

	assert.equal((await edit(b, { messageId: id, content: 'changed by Bob' })).ok, false);
	assert.equal((await edit(c, { messageId: id, content: 'changed by Cat' })).ok, false);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const stored = body.messages.find((m) => m._id === id);
	assert.equal(stored.content, 'mine');
	assert.equal(stored.editedAt, null);
});

test('empty, over-long and unknown edits are refused', async () => {
	const a = await t.socketFor(ann.token);
	const id = idFor(4);
	await sendText(a, 'original', id);

	assert.equal((await edit(a, { messageId: id, content: '   ' })).ok, false);
	assert.equal((await edit(a, { messageId: id, content: 'x'.repeat(4001) })).ok, false);
	assert.equal((await edit(a, { messageId: idFor(999), content: 'hi' })).ok, false);
	assert.equal((await edit(a, { messageId: 'not-an-id', content: 'hi' })).ok, false);
});

test('a message older than 15 minutes cannot be edited', async () => {
	const a = await t.socketFor(ann.token);
	const id = idFor(5);
	await sendText(a, 'old news', id);
	// Move the message 16 minutes into the past. The native driver is used because Mongoose manages createdAt itself.
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } });

	const ack = await edit(a, { messageId: id, content: 'new news' });
	assert.equal(ack.ok, false);
	assert.match(ack.error, /15 minutes/);
});
