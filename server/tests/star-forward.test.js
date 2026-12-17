const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

// Ann has chats with Bob (ab) and Cat (ac). Bob and Cat also have a chat (bc) that Ann is not in.
let t, ann, bob, cat, ab, ac, bc;

// sends a text over the socket and resolves with the ack
const sendText = (sock, chatId, _id, message) => new Promise((r) => sock.emit('newMessage', { chatId, message, _id }, r));
const openChat = async (from, to) => (await t.api('POST', '/chats', { token: from.token, body: { userId: to.user._id } })).body.chat._id;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	[ab, ac, bc] = [await openChat(ann, bob), await openChat(ann, cat), await openChat(bob, cat)];
});
after(() => t.stop());

test('a normal message has forwarded: false', async () => {
	const a = await t.socketFor(ann.token);
	assert.deepEqual(await sendText(a, ab, '65f100000000000000000001', 'hi'), { ok: true });
	const { body } = await t.api('GET', `/messages/${ab}`, { token: ann.token });
	assert.equal(body.messages.at(-1).forwarded, false);
});

test('an id already used in one chat cannot be reused in another chat', async () => {
	const a = await t.socketFor(ann.token);
	const res = await sendText(a, ac, '65f100000000000000000001', 'reused');
	assert.equal(res.ok, false);
	const { body } = await t.api('GET', `/messages/${ac}`, { token: ann.token });
	assert.equal(body.messages.some((m) => m._id === '65f100000000000000000001'), false);
});

test('star and unstar are idempotent and tell only my own apps', async () => {
	const [a2, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f100000000000000000001';
	let bobGot = false;
	b.on('message_starred', () => (bobGot = true));
	const live = t.waitFor(a2, 'message_starred');
	const first = await t.api('PUT', `/messages/${id}/star`, { token: ann.token });
	assert.equal(first.status, 200);
	assert.deepEqual(await live, { messageId: id, chatId: ab, starred: true });
	assert.equal((await t.api('PUT', `/messages/${id}/star`, { token: ann.token })).status, 200);
	assert.equal((await t.api('DELETE', `/messages/${id}/star`, { token: ann.token })).body.starred, false);
	assert.equal((await t.api('DELETE', `/messages/${id}/star`, { token: ann.token })).status, 200);
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(bobGot, false);
});

test('starring a message from a chat I am not in is refused', async () => {
	const b = await t.socketFor(bob.token);
	await sendText(b, bc, '65f100000000000000000002', 'bob to cat');
	assert.equal((await t.api('PUT', '/messages/65f100000000000000000002/star', { token: ann.token })).status, 404);
	assert.equal((await t.api('DELETE', '/messages/65f100000000000000000002/star', { token: ann.token })).status, 404);
	assert.equal((await t.api('PUT', '/messages/not-an-id/star', { token: ann.token })).status, 400);
});
