const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { EDIT_WINDOW_MS } = require('../src/services/messageService');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chat = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = chat.body.chat._id;
});
after(() => t.stop());

test('sender can edit a text message within 15 minutes; receiver sees it live and chat preview updates', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f100000000000000000001';

	const initialReceived = t.waitFor(b, 'newMessageReceived');
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'hello wrld', _id: id }, r));
	await initialReceived;

	const editedForSender = t.waitFor(a, 'messageEdited');
	const editedForReceiver = t.waitFor(b, 'messageEdited');
	const res = await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: '  hello world  ' } });

	assert.equal(res.status, 200);
	assert.equal(res.body.message.content, 'hello world');
	assert.ok(res.body.message.editedAt);

	const [senderEvent, receiverEvent] = await Promise.all([editedForSender, editedForReceiver]);
	assert.equal(senderEvent._id, id);
	assert.equal(senderEvent.content, 'hello world');
	assert.equal(receiverEvent._id, id);
	assert.equal(receiverEvent.content, 'hello world');
	assert.ok(receiverEvent.editedAt);

	// Persists across reload and updates the chat list last-message preview without altering unread count
	const history = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.equal(history.body.messages[0].content, 'hello world');
	assert.ok(history.body.messages[0].editedAt);

	const chats = await t.api('GET', '/chats', { token: bob.token });
	assert.equal(chats.body.chats[0].lastMessage.content, 'hello world');
	assert.equal(chats.body.chats[0].unreadCount, 1);
});

test('editing an older message keeps the newest message in the chat list preview', async () => {
	const a = await t.socketFor(ann.token);
	const oldId = '65f100000000000000000002';
	const newId = '65f100000000000000000003';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'first', _id: oldId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'latest', _id: newId }, r));

	const res = await t.api('PATCH', `/messages/${oldId}`, { token: ann.token, body: { content: 'first edited' } });
	assert.equal(res.status, 200);

	const chats = await t.api('GET', '/chats', { token: bob.token });
	assert.equal(chats.body.chats[0].lastMessage._id, newId);
	assert.equal(chats.body.chats[0].lastMessage.content, 'latest');
});

test('submitting identical text does not mark the message as edited', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f100000000000000000004';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'unchanged', _id: id }, r));

	const res = await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: 'unchanged' } });
	assert.equal(res.status, 200);
	assert.equal(res.body.message.editedAt, null);
});

test('validation: rejects empty, over-long, invalid id, missing message, and attachment-only message', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f100000000000000000005';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'valid', _id: id }, r));

	assert.equal((await t.api('PATCH', '/messages/not-an-id', { token: ann.token, body: { content: 'x' } })).status, 400);
	assert.equal((await t.api('PATCH', '/messages/65f100000000000000000099', { token: ann.token, body: { content: 'x' } })).status, 404);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: '   ' } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: 'x'.repeat(4001) } })).status, 400);

	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
	const upload = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	const uploaded = await upload.json();
	assert.equal((await t.api('PATCH', `/messages/${uploaded.message._id}`, { token: ann.token, body: { content: 'added' } })).status, 400);
});

test('authorization: only the sender in the chat can edit a message', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f100000000000000000006';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'private', _id: id }, r));

	assert.equal((await t.api('PATCH', `/messages/${id}`, { body: { content: 'hacked' } })).status, 401);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: bob.token, body: { content: 'hacked' } })).status, 403);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: cat.token, body: { content: 'hacked' } })).status, 404);
});

test('rejects editing a message older than 15 minutes', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f100000000000000000007';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'too old', _id: id }, r));

	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(id) },
		{ $set: { createdAt: new Date(Date.now() - EDIT_WINDOW_MS - 1000) } }
	);

	const res = await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: 'late edit' } });
	assert.equal(res.status, 400);
});
