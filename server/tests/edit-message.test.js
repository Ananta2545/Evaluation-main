const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, cat, chatId;

const oid = () => new mongoose.Types.ObjectId().toString();
const emitNewMessage = (socket, targetChatId, content, id) =>
	new Promise((resolve, reject) => {
		socket.emit('newMessage', { chatId: targetChatId, message: content, _id: id }, (res) => {
			if (res?.ok) resolve(id);
			else reject(new Error(res?.error || 'newMessage failed'));
		});
	});

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const opened = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = opened.body.chat._id;
});
after(() => t.stop());

test('the sender can edit their own text within 15 minutes and both people receive messageEdited', async () => {
	const [a1, a2, b] = await Promise.all([t.socketFor(ann.token), t.socketFor(ann.token), t.socketFor(bob.token)]);
	const id = oid();
	await emitNewMessage(a1, chatId, 'original text', id);

	const originalPage = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const original = originalPage.body.messages.find((m) => m._id === id);
	assert.equal(original.content, 'original text');
	assert.equal(original.editedAt, null);

	const receiverEdit = t.waitFor(b, 'messageEdited');
	const senderSecondAppEdit = t.waitFor(a2, 'messageEdited');
	const res = await t.api('PATCH', `/messages/${chatId}/${id}`, { token: ann.token, body: { content: '  updated text  ' } });

	assert.equal(res.status, 200);
	assert.equal(res.body.message.content, 'updated text');
	assert.ok(res.body.message.editedAt);
	assert.equal(res.body.message.createdAt, original.createdAt);
	assert.equal(res.body.message.status, original.status);

	const [gotB, gotA2] = await Promise.all([receiverEdit, senderSecondAppEdit]);
	assert.equal(gotB._id, id);
	assert.equal(gotB.content, 'updated text');
	assert.ok(gotB.editedAt);
	assert.equal(gotA2.content, 'updated text');

	const page = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body;
	const persisted = page.messages.find((m) => m._id === id);
	assert.equal(persisted.content, 'updated text');
	assert.ok(persisted.editedAt);

	const bobChat = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((c) => c._id === chatId);
	assert.equal(bobChat.lastMessage._id, id);
	assert.equal(bobChat.lastMessage.content, 'updated text');
});

test('only the sender can edit: the partner gets 403 and an outsider gets 404', async () => {
	const a = await t.socketFor(ann.token);
	const id = oid();
	await emitNewMessage(a, chatId, 'leave me', id);

	const partner = await t.api('PATCH', `/messages/${chatId}/${id}`, { token: bob.token, body: { content: 'changed by bob' } });
	assert.equal(partner.status, 403);

	const outsider = await t.api('PATCH', `/messages/${chatId}/${id}`, { token: cat.token, body: { content: 'changed by cat' } });
	assert.equal(outsider.status, 404);

	const unauthenticated = await t.api('PATCH', `/messages/${chatId}/${id}`, { body: { content: 'no token' } });
	assert.equal(unauthenticated.status, 401);

	const page = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body;
	assert.equal(page.messages.find((m) => m._id === id).content, 'leave me');
});

test('empty, over-long, unknown and attachment messages are refused', async () => {
	const a = await t.socketFor(ann.token);
	const id = oid();
	await emitNewMessage(a, chatId, 'keep this', id);

	assert.equal((await t.api('PATCH', `/messages/${chatId}/${id}`, { token: ann.token, body: { content: '   ' } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${id}`, { token: ann.token, body: { content: 'x'.repeat(4001) } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${chatId}/not-an-id`, { token: ann.token, body: { content: 'text' } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${oid()}`, { token: ann.token, body: { content: 'text' } })).status, 404);

	const withAttachment = await Message.create({
		chat: chatId,
		sender: ann.user._id,
		content: 'caption',
		attachments: [{ url: '/uploads/example.txt', name: 'example.txt', kind: 'file' }],
	});
	const attachmentEdit = await t.api('PATCH', `/messages/${chatId}/${withAttachment._id}`, { token: ann.token, body: { content: 'new caption' } });
	assert.equal(attachmentEdit.status, 400);

	const page = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body;
	assert.equal(page.messages.find((m) => m._id === id).content, 'keep this');
});

test('editing is refused after the 15-minute window', async () => {
	const opened = await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } });
	const expiryChatId = opened.body.chat._id;
	const a = await t.socketFor(ann.token);
	const id = oid();
	await emitNewMessage(a, expiryChatId, 'too old soon', id);

	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(id) },
		{ $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } }
	);

	const res = await t.api('PATCH', `/messages/${expiryChatId}/${id}`, { token: ann.token, body: { content: 'too late' } });
	assert.equal(res.status, 403);

	const page = (await t.api('GET', `/messages/${expiryChatId}`, { token: ann.token })).body;
	assert.equal(page.messages.find((m) => m._id === id).content, 'too old soon');
});

test('editing updates the preview only for the latest message and never reorders or changes unread count', async () => {
	const a = await t.socketFor(ann.token);
	const firstId = oid();
	const secondId = oid();
	await emitNewMessage(a, chatId, 'preview one', firstId);
	await emitNewMessage(a, chatId, 'preview two', secondId);

	const before = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((c) => c._id === chatId);
	assert.equal(before.lastMessage._id, secondId);
	assert.equal(before.lastMessage.content, 'preview two');

	const editOlder = await t.api('PATCH', `/messages/${chatId}/${firstId}`, { token: ann.token, body: { content: 'preview one edited' } });
	assert.equal(editOlder.status, 200);

	const afterOlder = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((c) => c._id === chatId);
	assert.equal(afterOlder.lastMessage._id, secondId);
	assert.equal(afterOlder.lastMessage.content, 'preview two');
	assert.equal(afterOlder.lastActivityAt, before.lastActivityAt);
	assert.equal(afterOlder.unreadCount, before.unreadCount);

	const editLatest = await t.api('PATCH', `/messages/${chatId}/${secondId}`, { token: ann.token, body: { content: 'preview two edited' } });
	assert.equal(editLatest.status, 200);

	const afterLatest = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((c) => c._id === chatId);
	assert.equal(afterLatest.lastMessage._id, secondId);
	assert.equal(afterLatest.lastMessage.content, 'preview two edited');
	assert.equal(afterLatest.lastActivityAt, before.lastActivityAt);
	assert.equal(afterLatest.unreadCount, before.unreadCount);
});
