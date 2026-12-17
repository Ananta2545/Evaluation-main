const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, cat, chatId;
const id = '65f0000000000000000000b4';

const edit = (user, content, messageId = id) => t.api('PATCH', `/messages/${messageId}`, { token: user.token, body: { content } });

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const { body } = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = body.chat._id;
	const a = await t.socketFor(ann.token);
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: 'helo', _id: id });
	await sent;
});
after(() => t.stop());

test('the sender edits a message: the other person gets it live and it is saved', async () => {
	const b = await t.socketFor(bob.token);
	const received = t.waitFor(b, 'messageEdited');
	const res = await edit(ann, '  hello  ');
	assert.equal(res.status, 200);
	const live = await received;
	assert.equal(live.content, 'hello');
	assert.ok(live.editedAt);

	const list = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.equal(list.body.messages[0].content, 'hello');
	const chats = await t.api('GET', '/chats', { token: bob.token });
	assert.equal(chats.body.chats[0].lastMessage.content, 'hello');
});

test('only the sender can edit, and a stranger cannot see the message', async () => {
	assert.equal((await edit(bob, 'hacked')).status, 403);
	assert.equal((await edit(cat, 'hacked')).status, 404);
});

test('bad input is refused', async () => {
	assert.equal((await edit(ann, '   ')).status, 400);
	assert.equal((await edit(ann, 'x'.repeat(4001))).status, 400);
	assert.equal((await edit(ann, 42)).status, 400);
	assert.equal((await edit(ann, 'hi', 'nope')).status, 400);
	assert.equal((await edit(ann, 'hi', String(new mongoose.Types.ObjectId()))).status, 404);
});

test('a message cannot be edited after 15 minutes', async () => {
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } });
	assert.equal((await edit(ann, 'too late')).status, 403);
});
