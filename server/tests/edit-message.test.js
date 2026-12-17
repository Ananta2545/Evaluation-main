const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, firstMsgId, secondMsgId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chatRes.body.chat._id;

	const a = await t.socketFor(ann.token);
	firstMsgId = '65f100000000000000000001';
	secondMsgId = '65f100000000000000000002';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'first message', _id: firstMsgId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'second message', _id: secondMsgId }, r));
});

after(() => t.stop());

test('sender can edit a message within 15 minutes and both participants get messageEdited live', async () => {
	const [aOtherTab, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const senderEvent = t.waitFor(aOtherTab, 'messageEdited');
	const receiverEvent = t.waitFor(b, 'messageEdited');

	const res = await t.api('PATCH', `/messages/${secondMsgId}`, {
		token: ann.token,
		body: { content: '  second message edited  ' },
	});
	assert.equal(res.status, 200);
	assert.equal(res.body.message.content, 'second message edited');
	assert.ok(res.body.message.editedAt);

	const [gotSender, gotReceiver] = await Promise.all([senderEvent, receiverEvent]);
	assert.equal(gotSender._id, secondMsgId);
	assert.equal(gotSender.content, 'second message edited');
	assert.ok(gotSender.editedAt);
	assert.equal(gotReceiver._id, secondMsgId);
	assert.equal(gotReceiver.content, 'second message edited');
	assert.ok(gotReceiver.editedAt);

	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chats[0].lastMessage.content, 'second message edited');

	const history = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const reloaded = history.find((m) => m._id === secondMsgId);
	assert.equal(reloaded.content, 'second message edited');
	assert.ok(reloaded.editedAt);
});

test('editing validation and permission checks', async () => {
	const empty = await t.api('PATCH', `/messages/${secondMsgId}`, { token: ann.token, body: { content: '   ' } });
	assert.equal(empty.status, 400);

	const tooLong = await t.api('PATCH', `/messages/${secondMsgId}`, { token: ann.token, body: { content: 'x'.repeat(4001) } });
	assert.equal(tooLong.status, 400);

	const badId = await t.api('PATCH', '/messages/not-an-id', { token: ann.token, body: { content: 'ok' } });
	assert.equal(badId.status, 400);

	const missing = await t.api('PATCH', '/messages/65f100000000000000009999', { token: ann.token, body: { content: 'ok' } });
	assert.equal(missing.status, 404);

	const partnerEdit = await t.api('PATCH', `/messages/${secondMsgId}`, { token: bob.token, body: { content: 'hijack' } });
	assert.equal(partnerEdit.status, 403);

	const outsiderEdit = await t.api('PATCH', `/messages/${secondMsgId}`, { token: cat.token, body: { content: 'hijack' } });
	assert.equal(outsiderEdit.status, 404);
});

test('messages older than 15 minutes cannot be edited', async () => {
	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(firstMsgId) },
		{ $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } }
	);

	const res = await t.api('PATCH', `/messages/${firstMsgId}`, { token: ann.token, body: { content: 'too late' } });
	assert.equal(res.status, 400);

	const history = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body.messages;
	const original = history.find((m) => m._id === firstMsgId);
	assert.equal(original.content, 'first message');
	assert.equal(original.editedAt, null);
});
