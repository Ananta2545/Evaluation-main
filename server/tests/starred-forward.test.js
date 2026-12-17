const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, dan;
let chatAB, chatAC, chatBC, chatAD;
let msg1Id, msg2Id;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat, dan] = await Promise.all([
		t.register('Ann'),
		t.register('Bob'),
		t.register('Cat'),
		t.register('Dan'),
	]);

	chatAB = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	chatAC = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	chatAD = (await t.api('POST', '/chats', { token: ann.token, body: { userId: dan.user._id } })).body.chat._id;
	chatBC = (await t.api('POST', '/chats', { token: bob.token, body: { userId: cat.user._id } })).body.chat._id;

	const a = await t.socketFor(ann.token);
	msg1Id = '65f100000000000000000001';
	msg2Id = '65f100000000000000000002';
	await new Promise((r) => a.emit('newMessage', { chatId: chatAB, message: 'First important note', _id: msg1Id }, r));
	await new Promise((r) => a.emit('newMessage', { chatId: chatAB, message: 'Second note to remember', _id: msg2Id }, r));
});

after(() => t.stop());

test('starred and forward routes require authentication', async () => {
	assert.equal((await t.api('GET', '/messages/starred')).status, 401);
	assert.equal((await t.api('PUT', `/messages/${msg1Id}/star`)).status, 401);
	assert.equal((await t.api('POST', `/messages/${msg1Id}/forward`, { body: { targetChatIds: [chatAC] } })).status, 401);
});

test('starring is per-user, survives reload, syncs across own tabs, and never leaks to partner', async () => {
	const [annTab1, annTab2, bobSocket] = await Promise.all([
		t.socketFor(ann.token),
		t.socketFor(ann.token),
		t.socketFor(bob.token),
	]);

	let bobSawStar = false;
	bobSocket.on('message_starred', () => {
		bobSawStar = true;
	});

	const tab1Event = t.waitFor(annTab1, 'message_starred');
	const tab2Event = t.waitFor(annTab2, 'message_starred');
	const res = await t.api('PUT', `/messages/${msg1Id}/star`, { token: ann.token, body: { starred: true } });
	assert.equal(res.status, 200);
	assert.equal(res.body.message.starred, true);
	assert.equal(res.body.message.forwarded, false);

	const [ev1, ev2] = await Promise.all([tab1Event, tab2Event]);
	assert.deepEqual(ev1, { chatId: chatAB, messageId: msg1Id, starred: true });
	assert.deepEqual(ev2, { chatId: chatAB, messageId: msg1Id, starred: true });

	await new Promise((r) => setTimeout(r, 100));
	assert.equal(bobSawStar, false);

	// Reload check: Ann sees starred=true, Bob sees starred=false
	const annMsgs = (await t.api('GET', `/messages/${chatAB}`, { token: ann.token })).body.messages;
	const bobMsgs = (await t.api('GET', `/messages/${chatAB}`, { token: bob.token })).body.messages;
	assert.equal(annMsgs.find((m) => m._id === msg1Id).starred, true);
	assert.equal(bobMsgs.find((m) => m._id === msg1Id).starred, false);

	// Starred list shows sender and partner metadata for Ann only
	const annStarred = (await t.api('GET', '/messages/starred', { token: ann.token })).body;
	assert.equal(annStarred.messages.length, 1);
	assert.equal(annStarred.messages[0]._id, msg1Id);
	assert.equal(annStarred.messages[0].senderName, 'Ann');
	assert.equal(annStarred.messages[0].chatPartner._id, bob.user._id);
	assert.equal((await t.api('GET', '/messages/starred', { token: bob.token })).body.messages.length, 0);

	// Idempotent explicit star + toggle unstar
	await t.api('PUT', `/messages/${msg1Id}/star`, { token: ann.token, body: { starred: true } });
	assert.equal((await t.api('GET', '/messages/starred', { token: ann.token })).body.messages.length, 1);

	const unstarEvent = t.waitFor(annTab2, 'message_starred');
	const unstarRes = await t.api('PUT', `/messages/${msg1Id}/star`, { token: ann.token });
	assert.equal(unstarRes.status, 200);
	assert.equal(unstarRes.body.message.starred, false);
	assert.deepEqual(await unstarEvent, { chatId: chatAB, messageId: msg1Id, starred: false });
	assert.equal((await t.api('GET', '/messages/starred', { token: ann.token })).body.messages.length, 0);
});

test('starred list supports chatId filter and pagination', async () => {
	await t.api('PUT', `/messages/${msg1Id}/star`, { token: ann.token, body: { starred: true } });
	await t.api('PUT', `/messages/${msg2Id}/star`, { token: ann.token, body: { starred: true } });

	const page1 = (await t.api('GET', `/messages/starred?chatId=${chatAB}&limit=1`, { token: ann.token })).body;
	assert.equal(page1.messages.length, 1);
	assert.equal(page1.messages[0]._id, msg2Id);
	assert.equal(page1.hasMore, true);

	const page2 = (await t.api('GET', `/messages/starred?chatId=${chatAB}&limit=1&before=${page1.messages[0]._id}`, { token: ann.token })).body;
	assert.equal(page2.messages.length, 1);
	assert.equal(page2.messages[0]._id, msg1Id);
	assert.equal(page2.hasMore, false);

	// Outsider cannot filter starred messages by a chat they are not in
	assert.equal((await t.api('GET', `/messages/starred?chatId=${chatAB}`, { token: cat.token })).status, 404);
});

test('star endpoint validates ids, payload and chat membership', async () => {
	assert.equal((await t.api('PUT', '/messages/not-an-id/star', { token: ann.token })).status, 400);
	assert.equal((await t.api('PUT', `/messages/${msg1Id}/star`, { token: ann.token, body: { starred: 'yes' } })).status, 400);
	assert.equal((await t.api('PUT', '/messages/65f100000000000000000099/star', { token: ann.token })).status, 404);
	// Cat is not in chatAB
	assert.equal((await t.api('PUT', `/messages/${msg1Id}/star`, { token: cat.token })).status, 404);
});

test('forwarding sends live copies marked "forwarded" to multiple target chats and deduplicates targets', async () => {
	const [annSocket, catSocket, danSocket] = await Promise.all([
		t.socketFor(ann.token),
		t.socketFor(cat.token),
		t.socketFor(dan.token),
	]);

	const catReceived = t.waitFor(catSocket, 'newMessageReceived');
	const danReceived = t.waitFor(danSocket, 'newMessageReceived');
	const annSent = t.waitFor(annSocket, 'messageSent');

	// Duplicate chatAC should only create one message in chatAC
	const res = await t.api('POST', `/messages/${msg1Id}/forward`, {
		token: ann.token,
		body: { targetChatIds: [chatAC, chatAD, chatAC] },
	});
	assert.equal(res.status, 201);
	assert.equal(res.body.messages.length, 2);
	assert.equal(res.body.messages.every((m) => m.forwarded === true && m.starred === false), true);

	const [gotCat, gotDan, echoed] = await Promise.all([catReceived, danReceived, annSent]);
	assert.equal(gotCat.chat, chatAC);
	assert.equal(gotCat.content, 'First important note');
	assert.equal(gotCat.forwarded, true);
	assert.equal(gotCat.sender, ann.user._id);

	assert.equal(gotDan.chat, chatAD);
	assert.equal(gotDan.content, 'First important note');
	assert.equal(gotDan.forwarded, true);
	assert.equal(echoed.forwarded, true);

	// Reload check: persisted as forwarded in both target chats, deduplicated in chatAC
	const acMessages = (await t.api('GET', `/messages/${chatAC}`, { token: cat.token })).body.messages;
	assert.equal(acMessages.length, 1);
	assert.equal(acMessages[0].forwarded, true);
	assert.equal(acMessages[0].content, 'First important note');
});

test('forwarding an attachment message copies attachments and marks it forwarded', async () => {
	const form = new FormData();
	form.append('chatId', chatAB);
	form.append('content', 'Check this doc');
	form.append('files', new Blob(['report data'], { type: 'text/plain' }), 'report.txt');
	const upload = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(upload.status, 201);
	const sourceMsg = (await upload.json()).message;

	const danSocket = await t.socketFor(dan.token);
	const received = t.waitFor(danSocket, 'newMessageReceived');

	const fwd = await t.api('POST', `/messages/${sourceMsg._id}/forward`, {
		token: ann.token,
		body: { targetChatIds: [chatAD] },
	});
	assert.equal(fwd.status, 201);
	const got = await received;
	assert.equal(got.forwarded, true);
	assert.equal(got.content, 'Check this doc');
	assert.equal(got.attachments.length, 1);
	assert.equal(got.attachments[0].name, 'report.txt');
	assert.equal(got.attachments[0].url, sourceMsg.attachments[0].url);
});

test('forwarding enforces permissions on source chat and every target chat atomically', async () => {
	// Outsider (Cat) cannot forward a message from chatAB
	assert.equal(
		(await t.api('POST', `/messages/${msg1Id}/forward`, { token: cat.token, body: { targetChatIds: [chatAC] } })).status,
		404
	);

	// Ann tries to forward to one valid chat (chatAC) AND one forbidden chat (chatBC) -> entire request rejected, 0 sent
	const beforeCount = (await t.api('GET', `/messages/${chatAC}`, { token: ann.token })).body.messages.length;
	const forbidden = await t.api('POST', `/messages/${msg1Id}/forward`, {
		token: ann.token,
		body: { targetChatIds: [chatAC, chatBC] },
	});
	assert.equal(forbidden.status, 404);
	const afterCount = (await t.api('GET', `/messages/${chatAC}`, { token: ann.token })).body.messages.length;
	assert.equal(afterCount, beforeCount);

	// Input validation
	assert.equal((await t.api('POST', '/messages/bad-id/forward', { token: ann.token, body: { targetChatIds: [chatAC] } })).status, 400);
	assert.equal((await t.api('POST', `/messages/${msg1Id}/forward`, { token: ann.token, body: { targetChatIds: [] } })).status, 400);
	assert.equal((await t.api('POST', `/messages/${msg1Id}/forward`, { token: ann.token, body: { targetChatIds: ['bad-chat'] } })).status, 400);
	const tooMany = Array.from({ length: 11 }, (_, i) => `65f2000000000000000000${String(i).padStart(2, '0')}`);
	assert.equal((await t.api('POST', `/messages/${msg1Id}/forward`, { token: ann.token, body: { targetChatIds: tooMany } })).status, 400);
	assert.equal(
		(await t.api('POST', '/messages/65f100000000000000000099/forward', { token: ann.token, body: { targetChatIds: [chatAC] } })).status,
		404
	);
});
