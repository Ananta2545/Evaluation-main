const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;
before(async () => {
	t = await startTestServer();
	ann = await t.register('Ada');
	bob = await t.register('Ben');
	cat = await t.register('Cara');
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
});
after(() => t.stop());

function send(socket, payload) {
	return new Promise((resolve, reject) => {
		socket.timeout(5000).emit('newMessage', payload, (error, ack) => error ? reject(error) : resolve(ack));
	});
}

test('reconnect and replay confirms the sender without a second recipient event', async () => {
	const receiver = await t.socketFor(bob.token);
	const events = [];
	receiver.on('newMessageReceived', (msg) => events.push(msg._id));
	const first = await t.socketFor(ann.token);
	const payload = { chatId, message: 'one', _id: '65f000000000000000000101' };
	const arrived = t.waitFor(receiver, 'newMessageReceived');
	first.emit('newMessage', payload);
	await arrived;
	first.disconnect();
	const second = await t.socketFor(ann.token);
	const echo = t.waitFor(second, 'messageSent');
	assert.equal((await send(second, payload)).ok, true);
	assert.equal((await echo)._id, payload._id);
	// A later event on the same connection acts as a barrier for the replay.
	const tail = { chatId, message: 'two', _id: '65f000000000000000000102' };
	const done = t.waitFor(receiver, 'newMessageReceived');
	assert.equal((await send(second, tail)).ok, true);
	await done;
	assert.deepEqual(events, [payload._id, tail._id]);
	const page = await t.api('GET', '/messages/' + chatId, { token: bob.token });
	assert.deepEqual(page.body.messages.map((m) => m._id), events);
});

test('two sender tabs racing the same id both receive confirmation', async () => {
	const tabs = await Promise.all([t.socketFor(ann.token), t.socketFor(ann.token)]);
	const payload = { chatId, message: 'race', _id: '65f000000000000000000103' };
	const replies = await Promise.all(tabs.map((socket) => send(socket, payload)));
	assert.ok(replies.every((reply) => reply.ok));
	const page = await t.api('GET', '/messages/' + chatId, { token: ann.token });
	assert.equal(page.body.messages.filter((m) => m._id === payload._id).length, 1);
});

test('replays must match the chat, sender and text, and invalid IDs are permanent failures', async () => {
	const a = await t.socketFor(ann.token);
	const b = await t.socketFor(bob.token);
	const other = await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } });
	const payload = { chatId, message: 'private', _id: '65f000000000000000000104' };
	assert.equal((await send(a, payload)).ok, true);
	for (const ack of [
		await send(a, { ...payload, chatId: other.body.chat._id }),
		await send(a, { ...payload, message: 'changed' }),
		await send(b, payload),
		await send(a, { ...payload, _id: 'bad-id' }),
		await send(await t.socketFor(cat.token), payload),
	]) {
		assert.equal(ack.ok, false);
		assert.equal(ack.retryable, false);
	}
});
