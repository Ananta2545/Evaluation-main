const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob;

before(async () => {
	t = await startTestServer();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
});
after(() => t.stop());

const openChat = async (a, b) => (await t.api('POST', '/chats', { token: a.token, body: { userId: b.user._id } })).body.chat;

test('replies carry a quoted preview of the original for text and attachments', async () => {
	const chat = await openChat(ann, bob);
	const annSocket = await t.socketFor(ann.token);
	await new Promise((resolve) => {
		annSocket.emit('newMessage', { chatId: chat._id, message: 'Original question' }, resolve);
	});
	const first = await Message.findOne({ chat: chat._id }).lean();
	assert.ok(first && first._id);

	const bobSocket = await t.socketFor(bob.token);
	const pushed = t.waitFor(bobSocket, 'newMessageReceived');
	const ack = await new Promise((resolve) => {
		annSocket.emit('newMessage', { chatId: chat._id, message: 'Here is the answer', replyTo: String(first._id) }, (res) => resolve(res));
	});
	const reply = await pushed;
	assert.equal(ack.ok, true);
	assert.equal(reply.replyTo._id, String(first._id));
	assert.equal(reply.replyTo.content, 'Original question');

	const listed = (await t.api('GET', '/messages/' + chat._id, { token: bob.token })).body.messages;
	const stored = listed.find((m) => m.replyTo?._id === String(first._id));
	assert.ok(stored);
	assert.equal(stored.replyTo.content, 'Original question');

	const form = new FormData();
	form.append('chatId', chat._id);
	form.append('replyTo', String(first._id));
	form.append('files', new Blob(['file bytes'], { type: 'text/plain' }), 'note.txt');
	const upload = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(upload.status, 201);
	const withFile = (await upload.json()).message;
	assert.equal(withFile.replyTo._id, String(first._id));
	assert.equal(withFile.attachments[0].name, 'note.txt');
});

test('a reply target from another chat is refused', async () => {
	const chat1 = await openChat(ann, bob);
	const third = await t.register('Cat');
	const chat2 = await openChat(third, ann);
	const outside = await Message.create({ chat: chat2._id, sender: ann.user._id, content: 'Elsewhere' });

	const socket = await t.socketFor(ann.token);
	const ack = await new Promise((resolve) => {
		socket.emit('newMessage', { chatId: chat1._id, message: 'Nope', replyTo: String(outside._id) }, (res) => resolve(res));
	});
	assert.equal(ack.ok, false);
	assert.match(ack.error, /same chat|not found/i);
});

test('a deleted original shows as Message deleted in the reply preview', async () => {
	const chat = await openChat(ann, bob);
	const original = await Message.create({ chat: chat._id, sender: bob.user._id, content: 'Going away' });
	await Message.updateOne({ _id: original._id }, { $set: { isDeleted: true, content: '' } });
	await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Still here', replyTo: original._id });

	const listed = (await t.api('GET', '/messages/' + chat._id, { token: ann.token })).body.messages;
	const reply = listed.find((m) => m.replyTo?._id === String(original._id));
	assert.equal(reply.replyTo.deleted, true);
});
