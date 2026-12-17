const crypto = require('crypto');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

// Small limits, so a flood fits in a test: 5 messages at once then 1 a second, the same text at most twice,
// muted for 1 s after 10 refusals, 3 open apps per person. Typing keeps its default: 5 at once.
const limits = {
	message: { capacity: 5, perSecond: 1 },
	duplicate: { max: 2 },
	mute: { after: 10, forMs: 1000 },
	socketsPerUser: 3,
};

let t;
let pairs = 0;
before(async () => {
	t = await startTestServer({ limits });
});
after(() => t.stop());

// New people for every test, so their budgets do not mix
const newPair = async () => {
	pairs += 1;
	const [sender, receiver] = [await t.register(`Sender${pairs}`), await t.register(`Receiver${pairs}`)];
	const { body } = await t.api('POST', '/chats', { token: sender.token, body: { userId: receiver.user._id } });
	return { sender, receiver, chatId: body.chat._id };
};

const newId = () => crypto.randomBytes(12).toString('hex');
const send = (socket, chatId, message, _id = newId()) => new Promise((resolve) => socket.emit('newMessage', { chatId, message, _id }, resolve));
const sendMany = (socket, chatId, count, text = 'flood message') => Promise.all(Array.from({ length: count }, (_, i) => send(socket, chatId, `${text} ${i}`)));
const outcome = (ack) => (ack.ok ? 'ok' : ack.code);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a flood gets the burst through, then RATE_LIMITED, then MUTED; only what got through is stored and delivered', async () => {
	const { sender, receiver, chatId } = await newPair();
	const [a, b] = [await t.socketFor(sender.token), await t.socketFor(receiver.token)];
	let delivered = 0;
	b.on('newMessageReceived', () => delivered++);

	const acks = await sendMany(a, chatId, 50);
	assert.deepEqual(acks.map(outcome), [...Array(5).fill('ok'), ...Array(10).fill('RATE_LIMITED'), ...Array(35).fill('MUTED')]);
	assert.ok(acks[5].retryAfterMs > 0 && acks[5].retryAfterMs <= 1000);
	assert.match(acks[5].error, /too fast/);
	assert.ok(acks[49].retryAfterMs > 0 && acks[49].retryAfterMs <= 1000);

	await wait(200);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: receiver.token });
	assert.equal(body.messages.length, 5);
	assert.equal(delivered, 5);
});

test('another person sends normally while someone floods', async () => {
	const flood = await newPair();
	const normal = await newPair();
	const [flooder, person] = [await t.socketFor(flood.sender.token), await t.socketFor(normal.sender.token)];
	const flooding = sendMany(flooder, flood.chatId, 300);
	const started = Date.now();
	assert.equal((await send(person, normal.chatId, 'hello, just a normal message')).ok, true);
	assert.ok(Date.now() - started < 1000, 'a normal message is not slowed down by the flood');
	await flooding;
});

test('two apps of the same person share one budget', async () => {
	const { sender, chatId } = await newPair();
	const [tab1, tab2] = [await t.socketFor(sender.token), await t.socketFor(sender.token)];
	const acks = (await Promise.all([sendMany(tab1, chatId, 4, 'from tab one'), sendMany(tab2, chatId, 4, 'from tab two')])).flat();
	assert.equal(acks.filter((ack) => ack.ok).length, 5);
});

test('after retryAfterMs a message goes through again, and a mute ends after its time', async () => {
	const { sender, chatId } = await newPair();
	const a = await t.socketFor(sender.token);
	const refused = (await sendMany(a, chatId, 6, 'first burst')).at(-1);
	assert.equal(refused.code, 'RATE_LIMITED');
	await wait(refused.retryAfterMs + 50);
	assert.equal((await send(a, chatId, 'after waiting a moment')).ok, true);

	const muted = (await sendMany(a, chatId, 12, 'second burst')).at(-1);
	assert.equal(muted.code, 'MUTED');
	await wait(muted.retryAfterMs + 50);
	assert.equal((await send(a, chatId, 'after the mute is over')).ok, true);
});

test('the same long text again and again is refused as spam, but re-sending the same message (same id) is not', async () => {
	const { sender, chatId } = await newPair();
	const a = await t.socketFor(sender.token);
	const spam = 'Buy cheap followers now!';
	const firstId = newId();
	assert.equal((await send(a, chatId, spam, firstId)).ok, true);
	assert.equal((await send(a, chatId, spam.toUpperCase())).ok, true);
	const third = await send(a, chatId, `  ${spam}  `);
	assert.equal(third.code, 'DUPLICATE');
	assert.ok(third.retryAfterMs > 0);
	assert.equal((await send(a, chatId, spam, firstId)).ok, true, 'the retry button sends the same id again');
});

test('short texts like "ok" can be repeated', async () => {
	const { sender, chatId } = await newPair();
	const a = await t.socketFor(sender.token);
	for (let i = 0; i < 3; i++) assert.equal((await send(a, chatId, 'ok')).ok, true);
});

test('a typing flood reaches the other person only up to the limit', async () => {
	const { sender, receiver, chatId } = await newPair();
	const [a, b] = [await t.socketFor(sender.token), await t.socketFor(receiver.token)];
	let typing = 0;
	b.on('typing', () => typing++);
	const acks = await Promise.all(Array.from({ length: 20 }, () => new Promise((resolve) => a.emit('typing', { chatId }, resolve))));
	await wait(200);
	assert.equal(acks.filter((ack) => ack.ok).length, 5);
	assert.equal(acks.at(-1).code, 'RATE_LIMITED');
	assert.equal(typing, 5);
});

test('malformed payloads are refused without stopping the server', async () => {
	const { sender, chatId } = await newPair();
	const a = await t.socketFor(sender.token);
	// `typing` with null used to throw outside the handler's try and crash the whole process
	a.emit('typing', null);
	a.emit('stopTyping', null);
	a.emit('messages_read', 'x');
	a.emit('message_delivered', null);
	assert.equal((await new Promise((resolve) => a.emit('newMessage', null, resolve))).code, 'EMPTY');
	assert.equal((await send(a, chatId, { text: 'not a string' })).code, 'EMPTY');
	await wait(100);
	assert.equal((await send(a, chatId, 'still here after all that')).ok, true);
});

test('one person cannot open more apps than the limit', async () => {
	const { sender } = await newPair();
	for (let i = 0; i < 3; i++) await t.socketFor(sender.token);
	await assert.rejects(t.socketFor(sender.token), /too_many_connections/);
});

test('a packet over 64 KB closes the socket', async () => {
	const { sender, chatId } = await newPair();
	const a = await t.socketFor(sender.token);
	const closed = t.waitFor(a, 'disconnect');
	a.emit('newMessage', { chatId, message: 'x'.repeat(100 * 1024) });
	assert.ok(await closed);
});

test('uploads are limited per person: the 21st in a minute gets 429', async () => {
	const { sender } = await newPair();
	const statuses = [];
	for (let i = 0; i < 21; i++) {
		const form = new FormData();
		form.append('chatId', 'not-a-chat');
		const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${sender.token}` }, body: form });
		statuses.push(res.status);
	}
	// The first 20 reach the route, which refuses the unknown chat (400); the 21st is stopped before it
	assert.deepEqual(statuses, [...Array(20).fill(400), 429]);
});
