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

test("my star shows in my pages and my list, never in the other person's", async () => {
	const id = '65f100000000000000000001';
	await t.api('PUT', `/messages/${id}/star`, { token: ann.token });
	const mine = await t.api('GET', `/messages/${ab}`, { token: ann.token });
	const theirs = await t.api('GET', `/messages/${ab}`, { token: bob.token });
	assert.equal(mine.body.messages.find((m) => m._id === id).starred, true);
	assert.equal(theirs.body.messages.find((m) => m._id === id).starred, false);
	const list = await t.api('GET', '/messages/starred', { token: ann.token });
	assert.equal(list.status, 200);
	assert.deepEqual(list.body.items.map((i) => i.message._id), [id]);
	assert.equal(list.body.items[0].message.starred, true);
	assert.equal(list.body.items[0].chat._id, ab);
	assert.equal(list.body.items[0].chat.partner.name, 'Bob');
	assert.equal((await t.api('GET', '/messages/starred', { token: bob.token })).body.items.length, 0);
});

test('starred list pages newest first and survives an unstar of the cursor', async () => {
	const a = await t.socketFor(ann.token);
	const ids = ['65f100000000000000000011', '65f100000000000000000012', '65f100000000000000000013'];
	for (const id of ids) {
		await sendText(a, ac, id, id);
		await t.api('PUT', `/messages/${id}/star`, { token: ann.token });
	}
	const p1 = await t.api('GET', '/messages/starred?limit=2', { token: ann.token });
	assert.deepEqual(p1.body.items.map((i) => i.message._id), [ids[2], ids[1]]);
	assert.equal(p1.body.hasMore, true);
	const last = p1.body.items.at(-1);
	await t.api('DELETE', `/messages/${last.message._id}/star`, { token: ann.token });
	const p2 = await t.api('GET', `/messages/starred?limit=2&before=${encodeURIComponent(last.starredAt)}&beforeId=${last.starId}`, { token: ann.token });
	assert.equal(p2.status, 200);
	assert.equal(p2.body.items[0].message._id, ids[0]);
	assert.equal((await t.api('GET', `/messages/starred?before=${encodeURIComponent(last.starredAt)}`, { token: ann.token })).status, 400);
	assert.equal((await t.api('GET', `/messages/starred?before=nope&beforeId=${last.starId}`, { token: ann.token })).status, 400);
});

const fwd = (token, messageId, targets) => t.api('POST', `/messages/${messageId}/forward`, { token, body: { targets } });
const src = '65f100000000000000000001'; // "hi", Ann's message in ab

test('forwarding to two chats delivers live with forwarded: true', async () => {
	const [b, c] = [await t.socketFor(bob.token), await t.socketFor(cat.token)];
	const [gotB, gotC] = [t.waitFor(b, 'newMessageReceived'), t.waitFor(c, 'newMessageReceived')];
	const res = await fwd(ann.token, src, [{ chatId: ab, id: '65f100000000000000000021' }, { chatId: ac, id: '65f100000000000000000022' }]);
	assert.equal(res.status, 201);
	assert.equal(res.body.messages.length, 2);
	const [mb, mc] = await Promise.all([gotB, gotC]);
	assert.equal(mb.forwarded, true);
	assert.equal(mc.forwarded, true);
	assert.equal(mc.content, 'hi');
	assert.equal(mc.sender, ann.user._id);
});

test('a retried forward with the same ids makes no second copy', async () => {
	const res = await fwd(ann.token, src, [{ chatId: ac, id: '65f100000000000000000022' }]);
	assert.equal(res.status, 201);
	const { body } = await t.api('GET', `/messages/${ac}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === '65f100000000000000000022').length, 1);
});

test('one target chat I am not in rejects the whole forward', async () => {
	const res = await fwd(ann.token, src, [{ chatId: ac, id: '65f100000000000000000031' }, { chatId: bc, id: '65f100000000000000000032' }]);
	assert.equal(res.status, 404);
	const { body } = await t.api('GET', `/messages/${ac}`, { token: ann.token });
	assert.equal(body.messages.some((m) => m._id === '65f100000000000000000031'), false);
});

test('forwarding from a chat I am not in is refused', async () => {
	assert.equal((await fwd(ann.token, '65f100000000000000000002', [{ chatId: ac, id: '65f100000000000000000033' }])).status, 404);
});

test('bad target lists are refused', async () => {
	const six = Array.from({ length: 6 }, (_, i) => ({ chatId: ac, id: `65f1000000000000000000${40 + i}` }));
	assert.equal((await fwd(ann.token, src, six)).status, 400);
	assert.equal((await fwd(ann.token, src, [])).status, 400);
	assert.equal((await fwd(ann.token, src, 'x')).status, 400);
	assert.equal((await fwd(ann.token, src, [{ chatId: ac, id: '65f100000000000000000050' }, { chatId: ac, id: '65f100000000000000000051' }])).status, 400);
	assert.equal((await fwd(ann.token, src, [{ chatId: { $ne: null }, id: '65f100000000000000000052' }])).status, 400);
	assert.equal((await fwd(ann.token, src, [{ chatId: 123, id: '65f100000000000000000053' }])).status, 400);
});

test('a target id that belongs to another chat is refused', async () => {
	assert.equal((await fwd(ann.token, src, [{ chatId: ac, id: '65f100000000000000000021' }])).status, 409);
});

test('a forwarded attachment points at the same file', async () => {
	const form = new FormData();
	form.append('chatId', ab);
	form.append('id', '65f100000000000000000060');
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'note.txt');
	const up = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	const original = (await up.json()).message;
	const res = await fwd(ann.token, original._id, [{ chatId: ac, id: '65f100000000000000000061' }]);
	assert.equal(res.status, 201);
	assert.equal(res.body.messages[0].attachments[0].url, original.attachments[0].url);
	assert.equal(res.body.messages[0].forwarded, true);
});
