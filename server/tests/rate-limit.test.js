// Integration tests for socket rate limiting, recovery, and spam guard over real sockets.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

const LIMITS = {
	messageBurst: 5,
	messagePerSec: 20,
	typingBurst: 5,
	typingPerSec: 5,
	repeatMax: 3,
	repeatWindowMs: 5000,
	strikeMax: 50,
	strikeWindowMs: 5000,
	cooldownMs: 500,
};

let t;
let seq = 0;

before(async () => {
	t = await startTestServer({ limits: LIMITS });
});

after(() => t.stop());

// Creates two fresh users per test so every test starts with its own rate-limit state.
const makePair = async () => {
	seq += 1;
	const [ann, bob] = [await t.register(`ann_${seq}`), await t.register(`bob_${seq}`)];
	const chat = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	return { a, b, ann, bob, chatId: chat.body.chat._id };
};

const send = (socket, chatId, message) => new Promise((resolve) => socket.emit('newMessage', { chatId, message }, resolve));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const storedCount = async (token, chatId) => (await t.api('GET', `/messages/${chatId}?limit=100`, { token })).body.messages.length;

test('flood of 1000 messages is throttled and refused messages are never stored', async () => {
	const { a, ann, chatId } = await makePair();
	const started = Date.now();
	const acks = await Promise.all(Array.from({ length: 1000 }, (_, i) => send(a, chatId, `flood-${i}`)));
	const elapsedSec = (Date.now() - started) / 1000;

	const accepted = acks.filter((r) => r.ok);
	const refused = acks.filter((r) => !r.ok);

	// Upper bound accounts for bucket refill during the test run so slow CI machines stay deterministic.
	assert.ok(accepted.length >= LIMITS.messageBurst);
	assert.ok(accepted.length <= LIMITS.messageBurst + Math.ceil(LIMITS.messagePerSec * elapsedSec) + 1);
	assert.ok(refused.length > 900);
	assert.ok(refused.every((r) => typeof r.error === 'string' && r.retryAfterMs > 0));
	assert.equal(await storedCount(ann.token, chatId), accepted.length);
});

test('flooding by one user does not slow down another user', async () => {
	const flooder = await makePair();
	const normal = await makePair();

	const flood = Promise.all(Array.from({ length: 300 }, (_, i) => send(flooder.a, flooder.chatId, `f-${i}`)));
	const [ack1, ack2] = await Promise.all([send(normal.a, normal.chatId, 'hi'), send(normal.a, normal.chatId, 'there')]);
	await flood;

	assert.equal(ack1.ok, true);
	assert.equal(ack2.ok, true);
});

test('user recovers after waiting retryAfterMs following a flood', async () => {
	const { a, chatId } = await makePair();
	const acks = await Promise.all(Array.from({ length: 100 }, (_, i) => send(a, chatId, `burst-${i}`)));
	const wait = Math.max(...acks.filter((r) => !r.ok).map((r) => r.retryAfterMs));

	const immediate = await send(a, chatId, 'too-soon');
	assert.equal(immediate.ok, false);

	await sleep(wait + 100);
	const recovered = await send(a, chatId, 'recovered');
	assert.equal(recovered.ok, true);
});

test('two tabs of the same user share one message budget', async () => {
	const { a, ann, chatId } = await makePair();
	const tab2 = await t.socketFor(ann.token);
	const started = Date.now();

	const acks = await Promise.all([
		...Array.from({ length: 10 }, (_, i) => send(a, chatId, `t1-${i}`)),
		...Array.from({ length: 10 }, (_, i) => send(tab2, chatId, `t2-${i}`)),
	]);
	const elapsedSec = (Date.now() - started) / 1000;
	const accepted = acks.filter((r) => r.ok).length;

	assert.ok(accepted >= LIMITS.messageBurst);
	assert.ok(accepted <= LIMITS.messageBurst + Math.ceil(LIMITS.messagePerSec * elapsedSec) + 1);
});

test('typing flood is throttled before reaching the other user', async () => {
	const { a, b, chatId } = await makePair();
	let received = 0;
	b.on('typing', () => {
		received += 1;
	});

	const started = Date.now();
	for (let i = 0; i < 200; i++) a.emit('typing', { chatId });
	await sleep(150);
	const elapsedSec = (Date.now() - started) / 1000;

	assert.ok(received >= 1);
	assert.ok(received <= LIMITS.typingBurst + Math.ceil(LIMITS.typingPerSec * elapsedSec) + 1);
});

test('repeating the same text triggers spam cool-down and recovers after cooldownMs', async () => {
	const { a, chatId } = await makePair();
	const acks = [];
	for (let i = 0; i < 4; i++) acks.push(await send(a, chatId, 'buy now'));

	assert.deepEqual(acks.map((r) => r.ok), [true, true, true, false]);
	assert.ok(acks[3].retryAfterMs > 0);

	const blocked = await send(a, chatId, 'different message');
	assert.equal(blocked.ok, false);

	await sleep(LIMITS.cooldownMs + 100);
	const afterCooldown = await send(a, chatId, 'normal again');
	assert.equal(afterCooldown.ok, true);
});

test('normal chatting pace is never refused and arrives live', async () => {
	const { a, b, chatId } = await makePair();
	for (let i = 1; i <= 6; i++) {
		const live = t.waitFor(b, 'newMessageReceived');
		const ack = await send(a, chatId, `chat-${i}`);
		assert.equal(ack.ok, true);
		const msg = await live;
		assert.equal(msg.content, `chat-${i}`);
		await sleep(80);
	}
});
