const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Message = require('../src/models/message.model');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, catChatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	catChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
});

after(() => t.stop());

test('replying to a text message delivers replyTo live and persists on reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const origId = '65f100000000000000000001';
	const replyId = '65f100000000000000000002';

	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Original message', _id: origId }, r));

	const received = t.waitFor(a, 'newMessageReceived');
	const sent = t.waitFor(b, 'messageSent');
	const ack = await new Promise((r) => b.emit('newMessage', { chatId, message: 'Replying back', _id: replyId, replyTo: origId }, r));
	assert.equal(ack.ok, true);

	const [got, echoed] = await Promise.all([received, sent]);
	assert.equal(got.replyTo._id, origId);
	assert.equal(got.replyTo.content, 'Original message');
	assert.equal(echoed.replyTo._id, origId);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const stored = body.messages.find((m) => m._id === replyId);
	assert.equal(stored.replyTo._id, origId);
	assert.equal(stored.replyTo.content, 'Original message');
});

test('replying works for attachment messages and replies with attachments', async () => {
	const form1 = new FormData();
	form1.append('chatId', chatId);
	form1.append('files', new Blob(['img'], { type: 'image/png' }), 'photo.png');
	const firstRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form1,
	});
	assert.equal(firstRes.status, 201);
	const origAttachmentMsg = (await firstRes.json()).message;

	const form2 = new FormData();
	form2.append('chatId', chatId);
	form2.append('replyTo', origAttachmentMsg._id);
	form2.append('content', 'Nice photo!');
	form2.append('files', new Blob(['doc'], { type: 'text/plain' }), 'info.txt');
	const replyRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${bob.token}` },
		body: form2,
	});
	assert.equal(replyRes.status, 201);
	const replyMsg = (await replyRes.json()).message;
	assert.equal(replyMsg.replyTo._id, origAttachmentMsg._id);
	assert.equal(replyMsg.replyTo.attachments[0].kind, 'image');
});

test('deleted original message resolves to deleted preview instead of failing', async () => {
	const a = await t.socketFor(ann.token);
	const tempId = '65f100000000000000000010';
	const childId = '65f100000000000000000011';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Soon deleted', _id: tempId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Child reply', _id: childId, replyTo: tempId }, r));

	await Message.deleteOne({ _id: tempId });

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const child = body.messages.find((m) => m._id === childId);
	assert.equal(child.replyTo._id, tempId);
	assert.equal(child.replyTo.deleted, true);
});

test('cross-chat and invalid replyTo ids are rejected', async () => {
	const a = await t.socketFor(ann.token);
	const otherChatMsgId = '65f100000000000000000020';
	await new Promise((r) => a.emit('newMessage', { chatId: catChatId, message: 'Secret in Cat chat', _id: otherChatMsgId }, r));

	const crossAck = await new Promise((r) => a.emit('newMessage', { chatId, message: 'Sneaky reply', replyTo: otherChatMsgId }, r));
	assert.equal(crossAck.ok, false);

	const badAck = await new Promise((r) => a.emit('newMessage', { chatId, message: 'Bad id', replyTo: 'not-an-id' }, r));
	assert.equal(badAck.ok, false);
});