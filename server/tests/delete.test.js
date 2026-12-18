const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');

let t, ann, bob, chat;

before(async () => {
	t = await startTestServer();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
	chat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat;
});
after(() => t.stop());

const remove = (socket, messageId, mode) =>
	new Promise((resolve) => {
		socket.emit('deleteMessage', { chatId: chat._id, messageId, mode }, (res) => resolve(res));
	});

const messagesOf = async (token) => (await t.api('GET', `/messages/${chat._id}`, { token })).body.messages;
const chatsOf = async (token) => (await t.api('GET', '/chats', { token })).body.chats;

test('delete for me hides the message only for that person, and updates their chat-list preview', async () => {
	const original = await Message.create({ chat: chat._id, sender: bob.user._id, content: 'Just for Bob to see' });
	const annSocket = await t.socketFor(ann.token);

	const result = await remove(annSocket, String(original._id), 'me');
	assert.equal(result.ok, true);
	assert.ok(!(await messagesOf(ann.token)).some((m) => m._id === String(original._id)));
	assert.ok((await messagesOf(bob.token)).some((m) => m._id === String(original._id)));

	const annChat = (await chatsOf(ann.token)).find((c) => c._id === chat._id);
	const bobChat = (await chatsOf(bob.token)).find((c) => c._id === chat._id);
	assert.equal(annChat.lastMessage.content, 'This message was deleted');
	assert.equal(annChat.lastMessage.hasAttachments, false);
	assert.equal(bobChat.lastMessage.content, 'Just for Bob to see');
});

test('delete for everyone clears the message, removes the file from disk and updates both previews', async () => {
	const form = new FormData();
	form.append('chatId', chat._id);
	form.append('files', new Blob(['attachment bytes'], { type: 'text/plain' }), 'note.txt');
	const upload = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(upload.status, 201);
	const sent = (await upload.json()).message;
	const file = path.join(UPLOAD_DIR, path.basename(sent.attachments[0].url));
	assert.equal(fs.existsSync(file), true);

	const annSocket = await t.socketFor(ann.token);
	const bobSocket = await t.socketFor(bob.token);
	const bobSees = t.waitFor(bobSocket, 'messageDeleted');
	const result = await remove(annSocket, sent._id, 'everyone');
	assert.equal(result.ok, true);
	const pushed = await bobSees;
	assert.equal(pushed.mode, 'everyone');
	assert.equal(pushed.message.isDeleted, true);
	assert.deepEqual(pushed.message.attachments, []);
	assert.equal(pushed.preview.content, 'This message was deleted');

	assert.equal(fs.existsSync(file), false);
	for (const token of [ann.token, bob.token]) {
		const stored = (await messagesOf(token)).find((m) => m._id === sent._id);
		assert.equal(stored.isDeleted, true);
		assert.equal(stored.content, '');
		assert.deepEqual(stored.attachments, []);
		const list = (await chatsOf(token)).find((c) => c._id === chat._id);
		assert.equal(list.lastMessage.content, 'This message was deleted');
		assert.equal(list.lastMessage.hasAttachments, false);
	}
});

test('strangers, the receiver, and sends older than 15 minutes cannot delete for everyone', async () => {
	const original = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Protected' });
	const annSocket = await t.socketFor(ann.token);
	const bobSocket = await t.socketFor(bob.token);
	const outsider = await t.register('Cat');
	const outsiderSocket = await t.socketFor(outsider.token);

	assert.equal((await remove(outsiderSocket, String(original._id), 'everyone')).ok, false);
	assert.equal(
		(await t.api('DELETE', `/messages/${original._id}`, { token: outsider.token, body: { mode: 'me' } })).status,
		404,
	);
	const byReceiver = await remove(bobSocket, String(original._id), 'everyone');
	assert.equal(byReceiver.ok, false);
	assert.match(byReceiver.error, /sender/i);

	const old = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Too old' });
	// Raw collection update: Mongoose timestamps would otherwise reset createdAt.
	await Message.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } });
	const tooLate = await remove(annSocket, String(old._id), 'everyone');
	assert.equal(tooLate.ok, false);
	assert.match(tooLate.error, /15 minutes/i);
	// No time limit for deleting your own view.
	assert.equal((await remove(annSocket, String(old._id), 'me')).ok, true);
});
