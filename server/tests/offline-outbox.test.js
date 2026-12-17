const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatAB, chatAC;

const emitAck = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatAB = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	chatAC = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
});
after(() => t.stop());

test('offline outbox burst flushed sequentially preserves exact FIFO order with no duplicates', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const received = [];
	b.on('newMessageReceived', (msg) => received.push(msg));

	const queued = [
		{ _id: '660000000000000000000001', message: 'first offline message' },
		{ _id: '660000000000000000000002', message: 'second offline message' },
		{ _id: '660000000000000000000003', message: 'third offline message' },
	];

	// Simulate flushing an outbox sequentially after reconnecting
	for (const item of queued) {
		const ack = await emitAck(a, 'newMessage', { chatId: chatAB, ...item });
		assert.equal(ack.ok, true);
		assert.equal(ack.message._id, item._id);
		assert.equal(ack.message.content, item.message);
	}

	// Wait briefly for receiver socket delivery
	await new Promise((r) => setTimeout(r, 100));
	assert.deepEqual(
		received.map((m) => m.content),
		['first offline message', 'second offline message', 'third offline message']
	);

	// Reloading from REST returns the same exact order and no duplicates
	const { body } = await t.api('GET', `/messages/${chatAB}`, { token: bob.token });
	assert.deepEqual(
		body.messages.map((m) => m._id),
		queued.map((q) => q._id)
	);
});

test('concurrent duplicate flushes from two tabs store once and notify receiver only once', async () => {
	const [tab1, tab2, b] = [await t.socketFor(ann.token), await t.socketFor(ann.token), await t.socketFor(bob.token)];
	await t.api('PUT', `/messages/read/${chatAB}`, { token: bob.token });

	const id = '660000000000000000000010';
	const receivedByBob = [];
	b.on('newMessageReceived', (msg) => {
		if (msg._id === id) receivedByBob.push(msg);
	});

	// Both tabs race to flush the exact same outbox item simultaneously
	const [ack1, ack2] = await Promise.all([
		emitAck(tab1, 'newMessage', { chatId: chatAB, message: 'from two tabs', _id: id }),
		emitAck(tab2, 'newMessage', { chatId: chatAB, message: 'from two tabs', _id: id }),
	]);
	assert.equal(ack1.ok, true);
	assert.equal(ack2.ok, true);
	assert.equal(ack1.message._id, id);
	assert.equal(ack2.message._id, id);

	// Third retry after reconnect should also be idempotent and not notify receiver again
	const ack3 = await emitAck(tab1, 'newMessage', { chatId: chatAB, message: 'from two tabs', _id: id });
	assert.equal(ack3.ok, true);

	await new Promise((r) => setTimeout(r, 150));
	assert.equal(receivedByBob.length, 1);

	const { body } = await t.api('GET', `/messages/${chatAB}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === id).length, 1);

	const inbox = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(inbox[0].unreadCount, 1);
});

test('security: reusing an existing message id across chats or users is rejected as permanent', async () => {
	const [a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];
	const id = '660000000000000000000020';

	const okAck = await emitAck(a, 'newMessage', { chatId: chatAB, message: 'private to bob', _id: id });
	assert.equal(okAck.ok, true);

	// Same user trying to replay that _id into a different chat must be rejected
	const crossChat = await emitAck(a, 'newMessage', { chatId: chatAC, message: 'private to bob', _id: id });
	assert.equal(crossChat.ok, false);
	assert.equal(crossChat.permanent, true);

	// Another participant trying to hijack the same _id must be rejected
	const hijack = await emitAck(b, 'newMessage', { chatId: chatAB, message: 'hijack', _id: id });
	assert.equal(hijack.ok, false);
	assert.equal(hijack.permanent, true);

	// Outsider to chatAB must be rejected with permanent flag
	const outsider = await emitAck(c, 'newMessage', { chatId: chatAB, message: 'sneak in', _id: '660000000000000000000021' });
	assert.equal(outsider.ok, false);
	assert.equal(outsider.permanent, true);

	// Cat's chat must not have received Ann's private message to Bob
	const catMsgs = (await t.api('GET', `/messages/${chatAC}`, { token: cat.token })).body.messages;
	assert.equal(catMsgs.length, 0);
});

test('validation failures return permanent error flag so outbox does not loop forever', async () => {
	const a = await t.socketFor(ann.token);
	const empty = await emitAck(a, 'newMessage', { chatId: chatAB, message: '   ', _id: '660000000000000000000030' });
	assert.equal(empty.ok, false);
	assert.equal(empty.permanent, true);

	const tooLong = await emitAck(a, 'newMessage', { chatId: chatAB, message: 'a'.repeat(4001), _id: '660000000000000000000031' });
	assert.equal(tooLong.ok, false);
	assert.equal(tooLong.permanent, true);
});

test('offline attachment upload with client-generated id is idempotent on retry', async () => {
	const id = '660000000000000000000040';
	const makeForm = () => {
		const form = new FormData();
		form.append('chatId', chatAB);
		form.append('id', id);
		form.append('files', new Blob(['offline-photo'], { type: 'text/plain' }), 'offline.txt');
		return form;
	};

	const r1 = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: makeForm(),
	});
	const r2 = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: makeForm(),
	});
	assert.equal(r1.status, 201);
	assert.equal(r2.status, 201);

	const { body } = await t.api('GET', `/messages/${chatAB}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === id).length, 1);
});
