const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');
const { DELETE_FOR_EVERYONE_WINDOW_MS } = require('../src/services/messageService');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

const sendText = (socket, id, text) =>
	new Promise((resolve, reject) => {
		socket.emit('newMessage', { chatId, message: text, _id: id }, (ack) => {
			if (ack?.ok) resolve(ack);
			else reject(new Error(ack?.error || 'newMessage failed'));
		});
	});

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const res = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	chatId = res.body.chat._id;
});

after(() => t.stop());

test('delete requires auth and validates messageId and scope', async () => {
	assert.equal((await t.api('DELETE', '/messages/65f000000000000000000099', { body: { scope: 'me' } })).status, 401);
	assert.equal((await t.api('DELETE', '/messages/not-an-id', { token: ann.token, body: { scope: 'me' } })).status, 400);

	const a = await t.socketFor(ann.token);
	const msgId = '65f100000000000000000001';
	await sendText(a, msgId, 'validate scope');

	const badScope = await t.api('DELETE', `/messages/${msgId}`, { token: ann.token, body: { scope: 'all' } });
	assert.equal(badScope.status, 400);
});

test('a stranger cannot delete a message for me or for everyone', async () => {
	const a = await t.socketFor(ann.token);
	const msgId = '65f100000000000000000002';
	await sendText(a, msgId, 'private message');

	const forMe = await t.api('DELETE', `/messages/${msgId}`, { token: cat.token, body: { scope: 'me' } });
	assert.equal(forMe.status, 404);

	const forAll = await t.api('DELETE', `/messages/${msgId}`, { token: cat.token, body: { scope: 'everyone' } });
	assert.equal(forAll.status, 404);
});

test('only the sender can delete for everyone, and only within 15 minutes', async () => {
	const a = await t.socketFor(ann.token);
	const msgId = '65f100000000000000000003';
	await sendText(a, msgId, 'ann only');

	// Partner (bob) cannot delete Ann's message for everyone
	const forbidden = await t.api('DELETE', `/messages/${msgId}`, { token: bob.token, body: { scope: 'everyone' } });
	assert.equal(forbidden.status, 403);

	// Backdate message past the 15-minute window (bypass Mongoose immutable createdAt)
	const oldDate = new Date(Date.now() - DELETE_FOR_EVERYONE_WINDOW_MS - 60_000);
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(msgId) }, { $set: { createdAt: oldDate } });

	const expired = await t.api('DELETE', `/messages/${msgId}`, { token: ann.token, body: { scope: 'everyone' } });
	assert.equal(expired.status, 400);
});

test('delete for me hides the message only for the caller, updates their inbox preview and unread count, and notifies only their sockets', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const m1 = '65f100000000000000000004';
	const m2 = '65f100000000000000000005';
	await sendText(a, m1, 'keep this');
	await sendText(a, m2, 'hide this for bob');
	await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });

	// Send one unread message from Ann so Bob has unreadCount >= 1
	const m3 = '65f100000000000000000006';
	await sendText(a, m3, 'unread to hide');

	let annSawEvent = false;
	a.once('messageDeleted', () => {
		annSawEvent = true;
	});
	const bobEvent = t.waitFor(b, 'messageDeleted');

	const del = await t.api('DELETE', `/messages/${m3}`, { token: bob.token, body: { scope: 'me' } });
	assert.equal(del.status, 200);
	assert.equal(del.body.scope, 'me');
	assert.equal(del.body.lastMessage._id, m2);
	assert.equal(del.body.unreadCount, 0);

	const evt = await bobEvent;
	assert.equal(evt.scope, 'me');
	assert.equal(evt.messageId, m3);
	assert.equal(evt.lastMessage._id, m2);
	assert.equal(evt.unreadCount, 0);

	await new Promise((r) => setTimeout(r, 100));
	assert.equal(annSawEvent, false);

	// Bob no longer sees m3 after reload, and his chat preview falls back to m2
	const bobMsgs = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	assert.equal(bobMsgs.some((m) => m._id === m3), false);
	const bobChats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(bobChats[0].lastMessage._id, m2);
	assert.equal(bobChats[0].unreadCount, 0);

	// Ann still sees m3 untouched
	const annMsgs = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body.messages;
	assert.equal(annMsgs.some((m) => m._id === m3 && !m.deleted), true);
	const annChats = (await t.api('GET', '/chats', { token: ann.token })).body.chats;
	assert.equal(annChats[0].lastMessage._id, m3);

	// Repeating "delete for me" is idempotent
	const repeat = await t.api('DELETE', `/messages/${m3}`, { token: bob.token, body: { scope: 'me' } });
	assert.equal(repeat.status, 200);
});

test('delete for everyone updates both users live, clears content, updates chat list preview, and removes attachment files from disk', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Upload a real attachment message
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('content', 'secret caption');
	form.append('files', new Blob(['delete me from disk'], { type: 'text/plain' }), 'secret.txt');

	const received = t.waitFor(b, 'newMessageReceived');
	const uploadRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(uploadRes.status, 201);
	const uploaded = await received;
	const relUrl = uploaded.attachments[0].url;
	const fileOnDisk = path.join(UPLOAD_DIR, path.basename(relUrl));

	assert.equal(fs.existsSync(fileOnDisk), true);
	assert.equal((await fetch(`${t.url}${relUrl}`)).status, 200);

	// Sender deletes for everyone
	const annDeleted = t.waitFor(a, 'messageDeleted');
	const bobDeleted = t.waitFor(b, 'messageDeleted');
	const delRes = await t.api('DELETE', `/messages/${uploaded._id}`, { token: ann.token, body: { scope: 'everyone' } });
	assert.equal(delRes.status, 200);
	assert.equal(delRes.body.scope, 'everyone');
	assert.equal(delRes.body.message.deleted, true);
	assert.equal(delRes.body.message.content, '');
	assert.deepEqual(delRes.body.message.attachments, []);

	const [evtA, evtB] = await Promise.all([annDeleted, bobDeleted]);
	assert.equal(evtA.scope, 'everyone');
	assert.equal(evtB.scope, 'everyone');
	assert.equal(evtA.messageId, uploaded._id);
	assert.equal(evtB.messageId, uploaded._id);
	assert.equal(evtB.lastMessage.deleted, true);
	assert.equal(evtB.unreadCount, 0);

	// Attachment is removed from disk and no longer served
	assert.equal(fs.existsSync(fileOnDisk), false);
	assert.equal((await fetch(`${t.url}${relUrl}`)).status, 404);

	// Survives reload for both users without leaking old text or attachment URLs
	for (const tok of [ann.token, bob.token]) {
		const msgs = (await t.api('GET', `/messages/${chatId}`, { token: tok })).body.messages;
		const found = msgs.find((m) => m._id === uploaded._id);
		assert.equal(found.deleted, true);
		assert.equal(found.content, '');
		assert.deepEqual(found.attachments, []);

		const chats = (await t.api('GET', '/chats', { token: tok })).body.chats;
		assert.equal(chats[0].lastMessage._id, uploaded._id);
		assert.equal(chats[0].lastMessage.deleted, true);
		assert.equal(chats[0].lastMessage.content, '');
		assert.equal(chats[0].lastMessage.hasAttachments, false);
	}

	// Repeating "delete for everyone" is idempotent
	const repeat = await t.api('DELETE', `/messages/${uploaded._id}`, { token: ann.token, body: { scope: 'everyone' } });
	assert.equal(repeat.status, 200);

	// Bob can still "delete for me" to clear the "This message was deleted" tombstone from his own view
	const clearTombstone = await t.api('DELETE', `/messages/${uploaded._id}`, { token: bob.token, body: { scope: 'me' } });
	assert.equal(clearTombstone.status, 200);
	const bobMsgsAfter = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	assert.equal(bobMsgsAfter.some((m) => m._id === uploaded._id), false);
});
