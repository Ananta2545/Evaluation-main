const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');
const { DELETE_FOR_EVERYONE_MS } = require('../src/services/messageService');

let t, ann, bob, cat, chatId, otherChatId;
let n = 0;
const nextId = () => `66a0000000000000000000${String(++n).padStart(2, '0')}`;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
});
after(() => t.stop());

const sendText = async (socket, text, chat = chatId) => {
	const id = nextId();
	const ack = await new Promise((r) => socket.emit('newMessage', { chatId: chat, message: text, _id: id }, r));
	assert.equal(ack.ok, true);
	return id;
};
const del = (token, messageId, scope, chat = chatId) => t.api('DELETE', `/messages/${chat}/${messageId}?for=${scope}`, { token });
const messagesOf = async (token) => (await t.api('GET', `/messages/${chatId}`, { token })).body.messages;
const previewOf = async (token) => (await t.api('GET', '/chats', { token })).body.chats.find((c) => c._id === chatId).lastMessage;
/** Every `event` a socket receives in the next `ms` */
const collect = (socket, event, ms = 300) =>
	new Promise((resolve) => {
		const got = [];
		const on = (p) => got.push(p);
		socket.on(event, on);
		setTimeout(() => {
			socket.off(event, on);
			resolve(got);
		}, ms);
	});

test('the sender deletes for everyone: both people see it live, after a reload and in the chat list', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = await sendText(a, 'oops, wrong chat');

	const toAnn = t.waitFor(a, 'messageDeleted');
	const toBob = t.waitFor(b, 'messageDeleted');
	const res = await del(ann.token, id, 'everyone');
	assert.equal(res.status, 200);
	const expected = { chatId, messageId: id, scope: 'everyone' };
	assert.deepEqual(await toAnn, expected);
	assert.deepEqual(await toBob, expected);

	for (const user of [ann, bob]) {
		const msg = (await messagesOf(user.token)).find((m) => m._id === id);
		assert.equal(msg.deleted, true);
		assert.equal(msg.content, '');
		assert.deepEqual(msg.attachments, []);
		const preview = await previewOf(user.token);
		assert.equal(preview._id, id);
		assert.equal(preview.deleted, true);
		assert.equal(preview.content, '');
	}
	// the text is gone from the database too, not only hidden
	assert.equal((await Message.findById(id).lean()).content, '');
});

test('deleting for everyone removes the attachment files from disk', async () => {
	const id = nextId();
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('id', id);
	form.append('files', new Blob(['secret plan'], { type: 'text/plain' }), 'plan.txt');
	const up = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(up.status, 201);
	const { url } = (await up.json()).message.attachments[0];
	const onDisk = path.join(UPLOAD_DIR, path.basename(url));
	assert.equal(fs.existsSync(onDisk), true);

	assert.equal((await del(ann.token, id, 'everyone')).status, 200);
	assert.equal(fs.existsSync(onDisk), false);
	assert.equal((await fetch(`${t.url}${url}`)).status, 404);
});

test('only the sender can delete for everyone; a stranger cannot delete at all', async () => {
	const a = await t.socketFor(ann.token);
	const id = await sendText(a, 'keep me');

	const byReceiver = await del(bob.token, id, 'everyone');
	assert.equal(byReceiver.status, 403);
	assert.equal((await del(cat.token, id, 'everyone')).status, 404);
	assert.equal((await del(cat.token, id, 'me')).status, 404);
	// a stranger cannot reach the message through a chat of their own either
	assert.equal((await del(cat.token, id, 'me', otherChatId)).status, 404);

	const msg = (await messagesOf(bob.token)).find((m) => m._id === id);
	assert.equal(msg.content, 'keep me');
	assert.equal(msg.deleted, false);
});

test(`delete for everyone is refused after ${DELETE_FOR_EVERYONE_MS / 60000} minutes`, async () => {
	const a = await t.socketFor(ann.token);
	const id = await sendText(a, 'old news');
	// through the driver: Mongoose keeps createdAt immutable
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - DELETE_FOR_EVERYONE_MS - 1000) } });

	const res = await del(ann.token, id, 'everyone');
	assert.equal(res.status, 403);
	assert.match(res.body.message, /within/);
	assert.equal((await Message.findById(id).lean()).deletedAt, null);
	// "for me" has no time limit
	assert.equal((await del(ann.token, id, 'me')).status, 200);
});

test('delete for me hides it from me only, on all my apps, and the chat list falls back to the previous message', async () => {
	const [annOtherTab, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const earlier = await sendText(b, 'earlier');
	const id = await sendText(b, 'just for Ann to hide');

	const otherTab = t.waitFor(annOtherTab, 'messageDeleted');
	const bobEvents = collect(b, 'messageDeleted');
	assert.equal((await del(ann.token, id, 'me')).status, 200);
	assert.deepEqual(await otherTab, { chatId, messageId: id, scope: 'me' });
	assert.equal((await bobEvents).length, 0); // Bob is not told

	assert.equal((await messagesOf(ann.token)).some((m) => m._id === id), false);
	assert.equal((await previewOf(ann.token))._id, earlier);
	const bobsCopy = (await messagesOf(bob.token)).find((m) => m._id === id);
	assert.equal(bobsCopy.content, 'just for Ann to hide');
	assert.equal((await previewOf(bob.token))._id, id);
	// who hid a message is never sent to anyone
	assert.equal('deletedFor' in bobsCopy, false);
});

test('bad input is refused', async () => {
	const a = await t.socketFor(ann.token);
	const id = await sendText(a, 'valid');
	assert.equal((await del(ann.token, id, 'nobody')).status, 400);
	assert.equal((await t.api('DELETE', `/messages/${chatId}/${id}`, { token: ann.token })).status, 400);
	assert.equal((await del(ann.token, 'not-an-id', 'me')).status, 400);
	assert.equal((await del(ann.token, '66a0000000000000000000ff', 'me')).status, 404);
	assert.equal((await del(ann.token, id, 'me', 'not-a-chat')).status, 400);
	// a real message, but asked for through another chat
	assert.equal((await del(ann.token, id, 'everyone', otherChatId)).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${chatId}/${id}?for=me`)).status, 401);
});

test('a double click or two tabs deleting at once: both succeed, the message is deleted once and announced once', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = await sendText(a, 'double click');
	const bobEvents = collect(b, 'messageDeleted');
	const [r1, r2] = await Promise.all([del(ann.token, id, 'everyone'), del(ann.token, id, 'everyone')]);
	assert.equal(r1.status, 200);
	assert.equal(r2.status, 200);
	assert.equal((await bobEvents).length, 1);

	// hiding twice keeps a single entry
	await Promise.all([del(bob.token, id, 'me'), del(bob.token, id, 'me')]);
	assert.equal((await Message.findById(id).lean()).deletedFor.length, 1);
});

test('a late retry of a deleted message does not bring its text back', async () => {
	const a = await t.socketFor(ann.token);
	const id = await sendText(a, 'gone for good');
	await del(ann.token, id, 'everyone');
	const echoed = t.waitFor(a, 'messageSent');
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: 'gone for good', _id: id }, r));
	assert.equal(ack.ok, true);
	const dto = await echoed;
	assert.equal(dto.deleted, true);
	assert.equal(dto.content, '');
});
