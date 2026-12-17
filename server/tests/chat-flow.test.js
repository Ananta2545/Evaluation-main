const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
});
after(() => t.stop());

test('registering twice with the same email is refused; wrong password is refused', async () => {
	const dup = await t.api('POST', '/auth/register', { body: { name: 'Ann', email: 'ann@test.dev', password: 'password123' } });
	assert.equal(dup.status, 409);
	const bad = await t.api('POST', '/auth/login', { body: { email: 'ann@test.dev', password: 'nope-nope-nope' } });
	assert.equal(bad.status, 401);
});

test('routes need a login', async () => {
	assert.equal((await t.api('GET', '/chats')).status, 401);
});

test('opening a chat is idempotent: one chat per pair, whoever opens it', async () => {
	const first = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(first.status, 201);
	chatId = first.body.chat._id;
	const again = await t.api('POST', '/chats', { token: bob.token, body: { userId: ann.user._id } });
	assert.equal(again.status, 200);
	assert.equal(again.body.chat._id, chatId);
	assert.equal((await t.api('POST', '/chats', { token: ann.token, body: { userId: ann.user._id } })).status, 400);
});

test('a text message reaches the receiver live, with sent -> delivered -> read ticks for the sender', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f000000000000000000001';

	const received = t.waitFor(b, 'newMessageReceived');
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: '  hello Bob  ', _id: id });
	const [got, echoed] = await Promise.all([received, sent]);
	assert.equal(got._id, id);
	assert.equal(got.content, 'hello Bob');
	assert.equal(got.sender, ann.user._id);
	assert.equal(echoed._id, id);

	const delivered = t.waitFor(a, 'messages_status');
	b.emit('message_delivered', { chatId, messageIds: [id] });
	assert.deepEqual(await delivered, { chatId, messageIds: [id], status: 'delivered' });

	const read = t.waitFor(a, 'messages_status');
	b.emit('messages_read', { chatId, messageIds: [id] });
	assert.equal((await read).status, 'read');

	// status never goes backwards
	b.emit('message_delivered', { chatId, messageIds: [id] });
	await new Promise((r) => setTimeout(r, 150));
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages[0].status, 'read');
});

test('sending the same message id twice stores it once', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000002';
	const ack1 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	const ack2 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	assert.equal(ack1.ok && ack2.ok, true);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === id).length, 1);
});

test('empty, over-long and outsider messages are refused', async () => {
	const c = await t.socketFor(cat.token);
	const empty = await new Promise((r) => c.emit('newMessage', { chatId, message: '   ' }, r));
	assert.equal(empty.ok, false);
	const outsider = await new Promise((r) => c.emit('newMessage', { chatId, message: 'let me in' }, r));
	assert.equal(outsider.ok, false);
	const long = await new Promise((r) => c.emit('newMessage', { chatId, message: 'x'.repeat(4001) }, r));
	assert.equal(long.ok, false);
});

test('an outsider cannot read a chat or its messages', async () => {
	assert.equal((await t.api('GET', `/chats/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('PUT', `/messages/read/${chatId}`, { token: cat.token })).status, 404);
});

test('chat list shows the last message and the unread count; marking read clears it', async () => {
	let list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list.length, 1);
	assert.equal(list[0].partner._id, ann.user._id);
	assert.equal(list[0].lastMessage.content, 'twice');
	assert.equal(list[0].unreadCount, 1); // "twice" arrived; "hello Bob" was read
	await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });
	list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list[0].unreadCount, 0);
});

test('messages come in pages, oldest first, with a "before" cursor', async () => {
	const a = await t.socketFor(ann.token);
	for (let i = 1; i <= 5; i++) await new Promise((r) => a.emit('newMessage', { chatId, message: `m${i}` }, r));
	const page1 = (await t.api('GET', `/messages/${chatId}?limit=3`, { token: ann.token })).body;
	assert.deepEqual(page1.messages.map((m) => m.content), ['m3', 'm4', 'm5']);
	assert.equal(page1.hasMore, true);
	const page2 = (await t.api('GET', `/messages/${chatId}?limit=3&before=${page1.messages[0]._id}`, { token: ann.token })).body;
	assert.deepEqual(page2.messages.map((m) => m.content), ['twice', 'm1', 'm2']);
});

test('typing is passed to the other person only', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const typing = t.waitFor(b, 'typing');
	a.emit('typing', { chatId });
	assert.deepEqual(await typing, { chatId, senderId: ann.user._id });
});

test('attachments: upload, share, and refuse a file a browser could run', async () => {
	const b = await t.socketFor(bob.token);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const msg = await received;
	assert.equal(msg.attachments[0].name, 'notes.txt');
	assert.equal(msg.attachments[0].kind, 'file');
	assert.equal((await fetch(`${t.url}${msg.attachments[0].url}`)).status, 200);

	const evil = new FormData();
	evil.append('chatId', chatId);
	evil.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
	const bad = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: evil });
	assert.equal(bad.status, 400);
});

test('a socket without a valid token is refused', async () => {
	await assert.rejects(t.socketFor('not-a-token'));
});

test('editing a message updates it live for both users, survives reload, and updates the chat list preview', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const olderId = '65f000000000000000000010';
	const latestId = '65f000000000000000000011';

	await new Promise((r) => a.emit('newMessage', { chatId, message: 'older text', _id: olderId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'latest text', _id: latestId }, r));

	const [senderEdited, receiverEdited, res] = await Promise.all([
		t.waitFor(a, 'messageEdited'),
		t.waitFor(b, 'messageEdited'),
		t.api('PATCH', `/messages/${latestId}`, { token: ann.token, body: { content: '  latest edited  ' } }),
	]);
	assert.equal(res.status, 200);
	assert.equal(res.body.message.content, 'latest edited');
	assert.equal(res.body.message.isEdited, true);
	assert.ok(res.body.message.editedAt);
	assert.equal(senderEdited.content, 'latest edited');
	assert.equal(receiverEdited.content, 'latest edited');
	assert.equal(receiverEdited.isEdited, true);

	const chatsAfterLatest = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chatsAfterLatest[0].lastMessage.content, 'latest edited');

	const olderReceived = t.waitFor(b, 'messageEdited');
	const socketAck = await new Promise((r) => a.emit('editMessage', { messageId: olderId, content: 'older edited' }, r));
	assert.equal(socketAck.ok, true);
	assert.equal((await olderReceived).content, 'older edited');

	const history = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const savedOlder = history.find((m) => m._id === olderId);
	assert.equal(savedOlder.content, 'older edited');
	assert.equal(savedOlder.isEdited, true);
	assert.ok(savedOlder.editedAt);

	// editing an earlier message does not overwrite the newest message preview
	const chatsAfterOlder = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chatsAfterOlder[0].lastMessage.content, 'latest edited');
});

test('editing rejects non-senders, outsiders, invalid ids, and empty or over-long content', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000012';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'original', _id: id }, r));

	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: bob.token, body: { content: 'hijack' } })).status, 403);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: cat.token, body: { content: 'intrude' } })).status, 404);
	assert.equal((await t.api('PATCH', '/messages/not-an-id', { token: ann.token, body: { content: 'bad id' } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: '   ' } })).status, 400);
	assert.equal((await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: 'x'.repeat(4001) } })).status, 400);
});

test('editing a message older than 15 minutes is refused', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000013';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'too old', _id: id }, r));

	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(id) },
		{ $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } }
	);

	const res = await t.api('PATCH', `/messages/${id}`, { token: ann.token, body: { content: 'late edit' } });
	assert.equal(res.status, 403);

	const ack = await new Promise((r) => a.emit('editMessage', { messageId: id, content: 'late socket edit' }, r));
	assert.equal(ack.ok, false);
});
