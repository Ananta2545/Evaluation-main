const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');
const { startTestServer } = require('./helpers');

const HOUR = 60 * 60 * 1000;
const makeId = () => String(new mongoose.Types.ObjectId());
let t, ann, bob, cat, chatId, otherChatId;

const openChat = async (me, partner) => (await t.api('POST', '/chats', { token: me.token, body: { userId: partner.user._id } })).body.chat._id;
const ask = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
const messagesOf = async (person, query = '') => (await t.api('GET', `/messages/${chatId}${query}`, { token: person.token })).body;
const chatRowOf = async (person) => (await t.api('GET', '/chats', { token: person.token })).body.chats.find((c) => c._id === chatId);

/** Sends a text message and returns its id */
const say = async (socket, message) => {
	const _id = makeId();
	assert.deepEqual(await ask(socket, 'newMessage', { chatId, message, _id }), { ok: true });
	return _id;
};

/** Fails if the event arrives within a short time */
const expectSilence = async (socket, event, ms = 200) => {
	const heard = [];
	const listen = (data) => heard.push(data);
	socket.on(event, listen);
	await new Promise((r) => setTimeout(r, ms));
	socket.off(event, listen);
	assert.deepEqual(heard, []);
};

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = await openChat(ann, bob);
	otherChatId = await openChat(ann, cat);
});
after(() => t.stop());

test('delete for everyone: both people see it live, after a reload and in the chat list', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = await say(a, 'wrong chat, sorry');

	const events = Promise.all([t.waitFor(a, 'messageDeleted'), t.waitFor(b, 'messageDeleted')]);
	assert.deepEqual(await ask(a, 'deleteMessage', { chatId, messageId: id, scope: 'everyone' }), { ok: true });
	for (const event of await events) {
		assert.equal(event.messageId, id);
		assert.equal(event.scope, 'everyone');
		assert.ok(event.deletedAt);
	}

	for (const person of [ann, bob]) {
		const message = (await messagesOf(person)).messages.find((m) => m._id === id);
		assert.ok(message.deletedAt);
		assert.equal(message.content, '');
		const { lastMessage } = await chatRowOf(person);
		assert.equal(lastMessage._id, id);
		assert.ok(lastMessage.deletedAt);
		assert.equal(lastMessage.content, '');
	}
});

test('delete for everyone removes the attachments from disk', async () => {
	const a = await t.socketFor(ann.token);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['one'], { type: 'text/plain' }), 'one.txt');
	form.append('files', new Blob(['two'], { type: 'text/plain' }), 'two.txt');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	const { message } = await res.json();
	const files = message.attachments.map((f) => path.join(UPLOAD_DIR, path.basename(f.url)));
	assert.equal(files.length, 2);
	assert.ok(files.every((f) => fs.existsSync(f)));

	assert.deepEqual(await ask(a, 'deleteMessage', { chatId, messageId: message._id, scope: 'everyone' }), { ok: true });
	assert.ok(files.every((f) => !fs.existsSync(f)));
	assert.equal((await fetch(`${t.url}${message.attachments[0].url}`)).status, 404);
	assert.deepEqual((await messagesOf(bob)).messages.find((m) => m._id === message._id).attachments, []);
});

test('delete for me: gone from all my apps and my chat list, the other person keeps it and is not told', async () => {
	const [laptop, phone, a] = [await t.socketFor(bob.token), await t.socketFor(bob.token), await t.socketFor(ann.token)];
	await say(a, 'keep this one');
	const id = await say(a, 'bob hides this one');

	const myApps = Promise.all([t.waitFor(laptop, 'messageDeleted'), t.waitFor(phone, 'messageDeleted')]);
	const silence = expectSilence(a, 'messageDeleted');
	assert.deepEqual(await ask(laptop, 'deleteMessage', { chatId, messageId: id, scope: 'me' }), { ok: true });
	for (const event of await myApps) assert.deepEqual(event, { chatId, messageId: id, scope: 'me' });
	await silence;

	assert.equal((await messagesOf(bob)).messages.some((m) => m._id === id), false);
	assert.equal((await chatRowOf(bob)).lastMessage.content, 'keep this one');

	const annsCopy = (await messagesOf(ann)).messages.find((m) => m._id === id);
	assert.equal(annsCopy.content, 'bob hides this one');
	assert.equal(annsCopy.deletedAt, null);
	assert.equal('deletedFor' in annsCopy, false);
	assert.equal((await chatRowOf(ann)).lastMessage.content, 'bob hides this one');
});

test('a stranger, the receiver and bad requests cannot delete anything', async () => {
	const [a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
	const id = await say(a, 'still here');
	const refused = async (socket, payload, reason) => {
		const ack = await ask(socket, 'deleteMessage', payload);
		assert.equal(ack.ok, false);
		assert.match(ack.error, reason);
	};

	// Cat is not in this chat
	await refused(c, { chatId, messageId: id, scope: 'everyone' }, /chat not found/i);
	await refused(c, { chatId, messageId: id, scope: 'me' }, /chat not found/i);
	// Cat names a chat she is in, but the message belongs to another one
	await refused(c, { chatId: otherChatId, messageId: id, scope: 'everyone' }, /message not found/i);
	await refused(c, { chatId: otherChatId, messageId: id, scope: 'me' }, /message not found/i);
	// Bob received it, he did not send it
	await refused(b, { chatId, messageId: id, scope: 'everyone' }, /your own messages/i);
	await refused(a, { chatId, messageId: 'nope', scope: 'everyone' }, /invalid message id/i);
	await refused(a, { chatId, messageId: makeId(), scope: 'everyone' }, /message not found/i);
	await refused(a, { chatId, messageId: id, scope: 'toString' }, /choose who/i);
	await refused(a, null, /could not delete/i);

	for (const person of [ann, bob]) {
		const message = (await messagesOf(person)).messages.find((m) => m._id === id);
		assert.equal(message.content, 'still here');
		assert.equal(message.deletedAt, null);
	}
});

test('after one hour a message can only be deleted for me', async () => {
	const a = await t.socketFor(ann.token);
	const [recent, old] = [await say(a, '59 minutes old'), await say(a, '61 minutes old')];
	// createdAt can't be changed through mongoose, so write it directly
	const age = (id, ms) => Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - ms) } });
	await age(recent, HOUR - 60_000);
	await age(old, HOUR + 60_000);

	assert.equal((await ask(a, 'deleteMessage', { chatId, messageId: recent, scope: 'everyone' })).ok, true);
	const late = await ask(a, 'deleteMessage', { chatId, messageId: old, scope: 'everyone' });
	assert.equal(late.ok, false);
	assert.match(late.error, /too old/i);
	assert.equal((await messagesOf(bob)).messages.find((m) => m._id === old).content, '61 minutes old');
	assert.equal((await ask(a, 'deleteMessage', { chatId, messageId: old, scope: 'me' })).ok, true);
});

test('an unread message that is deleted no longer counts as unread', async () => {
	const a = await t.socketFor(ann.token);
	await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });
	const [first, second] = [await say(a, 'unread 1'), await say(a, 'unread 2')];
	await say(a, 'unread 3');
	assert.equal((await chatRowOf(bob)).unreadCount, 3);

	await ask(a, 'deleteMessage', { chatId, messageId: first, scope: 'everyone' });
	assert.equal((await chatRowOf(bob)).unreadCount, 2);
	const b = await t.socketFor(bob.token);
	await ask(b, 'deleteMessage', { chatId, messageId: second, scope: 'me' });
	assert.equal((await chatRowOf(bob)).unreadCount, 1);
});

test('deleting twice at once works once, and sending the same id again does not bring the message back', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = await say(a, 'double click');
	let events = 0;
	b.on('messageDeleted', () => events++);

	const request = { chatId, messageId: id, scope: 'everyone' };
	assert.deepEqual(await Promise.all([ask(a, 'deleteMessage', request), ask(a, 'deleteMessage', request)]), [{ ok: true }, { ok: true }]);
	assert.equal((await ask(a, 'newMessage', { chatId, message: 'double click', _id: id })).ok, true);
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(events, 1);

	const message = (await messagesOf(bob)).messages.find((m) => m._id === id);
	assert.ok(message.deletedAt);
	assert.equal(message.content, '');
});

test('pages stay full when messages inside them are deleted for me', async () => {
	const a = await t.socketFor(ann.token);
	const ids = [];
	for (let i = 1; i <= 5; i++) ids.push(await say(a, `p${i}`));
	await ask(a, 'deleteMessage', { chatId, messageId: ids[3], scope: 'me' });

	const page = await messagesOf(ann, '?limit=3');
	assert.deepEqual(page.messages.map((m) => m.content), ['p2', 'p3', 'p5']);
	// the oldest message I have was deleted for me after it was loaded: it still works as a cursor
	await ask(a, 'deleteMessage', { chatId, messageId: ids[1], scope: 'me' });
	const older = await messagesOf(ann, `?limit=1&before=${ids[1]}`);
	assert.deepEqual(older.messages.map((m) => m.content), ['p1']);
});
