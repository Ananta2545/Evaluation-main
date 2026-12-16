const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');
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

test('reply: live text reply delivers to both users and persists across reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const origId = '65f000000000000000000010';
	const replyId = '65f000000000000000000011';

	const origGot = t.waitFor(b, 'newMessageReceived');
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Original text', _id: origId }, r));
	await origGot;

	const sent = t.waitFor(b, 'messageSent');
	const received = t.waitFor(a, 'newMessageReceived');
	const ack = await new Promise((r) => b.emit('newMessage', { chatId, message: 'Replying to Ann', _id: replyId, replyTo: origId }, r));
	assert.equal(ack.ok, true);

	const [echoed, got] = await Promise.all([sent, received]);
	assert.deepEqual(echoed.replyTo, { _id: origId, sender: ann.user._id, content: 'Original text', attachments: [], deleted: false });
	assert.deepEqual(got.replyTo, { _id: origId, sender: ann.user._id, content: 'Original text', attachments: [], deleted: false });

	// Retry same id with replyTo stays idempotent and keeps replyTo
	const retrySent = t.waitFor(b, 'messageSent');
	const retryAck = await new Promise((r) => b.emit('newMessage', { chatId, message: 'Replying to Ann', _id: replyId, replyTo: origId }, r));
	assert.equal(retryAck.ok, true);
	assert.equal((await retrySent).replyTo._id, origId);

	// Reload simulation & pagination persistence
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const matches = body.messages.filter((m) => m._id === replyId);
	assert.equal(matches.length, 1);
	assert.deepEqual(matches[0].replyTo, { _id: origId, sender: ann.user._id, content: 'Original text', attachments: [], deleted: false });
	const origLoaded = body.messages.find((m) => m._id === origId);
	assert.equal(origLoaded.replyTo, null);

	const paged = (await t.api('GET', `/messages/${chatId}?limit=1`, { token: bob.token })).body;
	assert.equal(paged.messages[0]._id, replyId);
	assert.equal(paged.messages[0].replyTo._id, origId);
});

test('reply: works for replying to an attachment and replying with an attachment', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Ann sends an image attachment with caption
	const form1 = new FormData();
	form1.append('chatId', chatId);
	form1.append('content', 'Check this photo');
	form1.append('files', new Blob(['fake-png'], { type: 'image/png' }), 'photo.png');
	const attMsgRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form1,
	});
	assert.equal(attMsgRes.status, 201);
	const attMsg = (await attMsgRes.json()).message;

	// Bob replies with text to Ann's attachment
	const receivedTextReply = t.waitFor(a, 'newMessageReceived');
	const ack = await new Promise((r) => b.emit('newMessage', { chatId, message: 'Nice photo!', replyTo: attMsg._id }, r));
	assert.equal(ack.ok, true);
	const textReply = await receivedTextReply;
	assert.equal(textReply.replyTo._id, attMsg._id);
	assert.equal(textReply.replyTo.deleted, false);
	assert.equal(textReply.replyTo.content, 'Check this photo');
	assert.equal(textReply.replyTo.attachments[0].kind, 'image');
	assert.equal(textReply.replyTo.attachments[0].name, 'photo.png');
	assert.equal(textReply.replyTo.attachments[0].url, attMsg.attachments[0].url);
	assert.equal(textReply.replyTo.attachments[0].url.startsWith('/uploads/'), true);

	// Ann replies with a document attachment to Bob's text reply
	const form2 = new FormData();
	form2.append('chatId', chatId);
	form2.append('replyTo', textReply._id);
	form2.append('files', new Blob(['doc-body'], { type: 'application/pdf' }), 'spec.pdf');
	const receivedAttReply = t.waitFor(b, 'newMessageReceived');
	const attReplyRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form2,
	});
	assert.equal(attReplyRes.status, 201);
	const attReplyBody = await attReplyRes.json();
	assert.equal(attReplyBody.message.replyTo._id, textReply._id);
	assert.equal(attReplyBody.message.replyTo.content, 'Nice photo!');
	const liveAttReply = await receivedAttReply;
	assert.equal(liveAttReply.replyTo._id, textReply._id);
});

test('reply: rejects cross-chat, nonexistent, malformed, and unauthorized reply references', async () => {
	// Separate chat between Ann and Cat
	const annCatChat = await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } });
	const otherChatId = annCatChat.body.chat._id;
	const a = await t.socketFor(ann.token);
	const c = await t.socketFor(cat.token);

	const catMsgPromise = t.waitFor(a, 'newMessageReceived');
	await new Promise((r) => c.emit('newMessage', { chatId: otherChatId, message: 'Secret in other chat' }, r));
	const catMsg = await catMsgPromise;

	// Cross-chat reply in Ann <-> Bob chat is refused via socket
	const crossSocket = await new Promise((r) => a.emit('newMessage', { chatId, message: 'Leak?', replyTo: catMsg._id }, r));
	assert.equal(crossSocket.ok, false);

	// Cross-chat reply via attachment endpoint is refused (400) and does not leave orphaned upload on disk
	const uploadsBefore = fs.readdirSync(UPLOAD_DIR);
	const crossForm = new FormData();
	crossForm.append('chatId', chatId);
	crossForm.append('replyTo', catMsg._id);
	crossForm.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
	const crossRest = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: crossForm,
	});
	assert.equal(crossRest.status, 400);
	assert.deepEqual(fs.readdirSync(UPLOAD_DIR), uploadsBefore);

	// Nonexistent ObjectId (socket + REST)
	const missingSocket = await new Promise((r) =>
		a.emit('newMessage', { chatId, message: 'Ghost', replyTo: '65f00000000000000000ffff' }, r)
	);
	assert.equal(missingSocket.ok, false);
	const missingForm = new FormData();
	missingForm.append('chatId', chatId);
	missingForm.append('replyTo', '65f00000000000000000ffff');
	missingForm.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
	const missingRest = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: missingForm,
	});
	assert.equal(missingRest.status, 400);

	// Malformed and non-string replyTo values (socket + REST)
	for (const badValue of ['not-an-id', '123456789012', 12345, { _id: '65f000000000000000000010' }]) {
		const badSocket = await new Promise((r) => a.emit('newMessage', { chatId, message: 'Bad', replyTo: badValue }, r));
		assert.equal(badSocket.ok, false);
	}
	const badForm = new FormData();
	badForm.append('chatId', chatId);
	badForm.append('replyTo', 'not-an-id');
	badForm.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
	const badRest = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: badForm,
	});
	assert.equal(badRest.status, 400);

	// Outsider Cat cannot reply inside Ann <-> Bob chat
	const outsiderSocket = await new Promise((r) => c.emit('newMessage', { chatId, message: 'Intruder', replyTo: '65f000000000000000000010' }, r));
	assert.equal(outsiderSocket.ok, false);
	const outsiderForm = new FormData();
	outsiderForm.append('chatId', chatId);
	outsiderForm.append('replyTo', '65f000000000000000000010');
	outsiderForm.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
	const outsiderRest = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${cat.token}` },
		body: outsiderForm,
	});
	assert.equal(outsiderRest.status, 404);
});

test('reply: legacy messages without replyTo keep working and deleted originals return deleted marker', async () => {
	// Insert a legacy message directly without replyTo in DB
	const legacy = await Message.create({
		chat: new mongoose.Types.ObjectId(chatId),
		sender: new mongoose.Types.ObjectId(ann.user._id),
		content: 'Legacy message',
	});
	await Message.updateOne({ _id: legacy._id }, { $unset: { replyTo: '' } });

	const b = await t.socketFor(bob.token);
	const replyToLegacyId = '65f000000000000000000020';
	const ack1 = await new Promise((r) =>
		b.emit('newMessage', { chatId, message: 'Reply to legacy', _id: replyToLegacyId, replyTo: String(legacy._id) }, r)
	);
	assert.equal(ack1.ok, true);

	// Create another message, reply to it, then hard-delete the original (B3 hard-delete compatibility)
	const a = await t.socketFor(ann.token);
	const doomedId = '65f000000000000000000021';
	const replyToDoomedId = '65f000000000000000000022';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Soon deleted', _id: doomedId }, r));
	await new Promise((r) =>
		b.emit('newMessage', { chatId, message: 'Reply to doomed', _id: replyToDoomedId, replyTo: doomedId }, r)
	);
	await Message.deleteOne({ _id: doomedId });

	// Create another message, reply to it, then mark it soft-deleted (B3 soft-delete compatibility)
	const softId = '65f000000000000000000023';
	const replyToSoftId = '65f000000000000000000024';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Soft deleted', _id: softId }, r));
	await new Promise((r) =>
		b.emit('newMessage', { chatId, message: 'Reply to soft', _id: replyToSoftId, replyTo: softId }, r)
	);
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(softId) }, { $set: { deletedAt: new Date(), content: '' } });

	// Create another message, reply to it, then mark deletedFor Ann only (B3 "Delete for me" compatibility)
	const hiddenId = '65f000000000000000000025';
	const replyToHiddenId = '65f000000000000000000026';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Hidden for Ann', _id: hiddenId }, r));
	await new Promise((r) =>
		b.emit('newMessage', { chatId, message: 'Reply to hidden', _id: replyToHiddenId, replyTo: hiddenId }, r)
	);
	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(hiddenId) },
		{ $set: { deletedFor: [new mongoose.Types.ObjectId(ann.user._id)] } }
	);

	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const legacyLoaded = body.messages.find((m) => m._id === String(legacy._id));
	assert.equal(legacyLoaded.replyTo, null);

	const legacyReplyLoaded = body.messages.find((m) => m._id === replyToLegacyId);
	assert.equal(legacyReplyLoaded.replyTo.content, 'Legacy message');

	const hardDeletedReply = body.messages.find((m) => m._id === replyToDoomedId);
	assert.deepEqual(hardDeletedReply.replyTo, { _id: doomedId, deleted: true });

	const softDeletedReply = body.messages.find((m) => m._id === replyToSoftId);
	assert.deepEqual(softDeletedReply.replyTo, { _id: softId, deleted: true });

	const hiddenForAnnReply = body.messages.find((m) => m._id === replyToHiddenId);
	assert.deepEqual(hiddenForAnnReply.replyTo, { _id: hiddenId, deleted: true });

	const bobView = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body;
	const visibleForBobReply = bobView.messages.find((m) => m._id === replyToHiddenId);
	assert.equal(visibleForBobReply.replyTo.deleted, false);
	assert.equal(visibleForBobReply.replyTo.content, 'Hidden for Ann');
});
