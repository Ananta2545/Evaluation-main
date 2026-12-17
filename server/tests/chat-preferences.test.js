const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const created = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(created.status, 201);
	chatId = created.body.chat._id;
});

after(() => t.stop());

test('chat preferences require authentication and chat participant membership', async () => {
	assert.equal((await t.api('PATCH', `/chats/${chatId}/preferences`, { body: { pinned: true } })).status, 401);
	assert.equal(
		(await t.api('PATCH', `/chats/${chatId}/preferences`, { token: cat.token, body: { pinned: true } })).status,
		404
	);
});

test('chat preferences reject non-boolean values', async () => {
	for (const body of [{ pinned: 'yes' }, { muted: 1 }, { archived: null }]) {
		const res = await t.api('PATCH', `/chats/${chatId}/preferences`, { token: ann.token, body });
		assert.equal(res.status, 400);
	}
});

test('pin, mute, and archive update per-user state, persist across reload, and stay private to the viewer', async () => {
	const annSocket = await t.socketFor(ann.token);
	const liveEvent = t.waitFor(annSocket, 'chat_preferences_updated');

	const patched = await t.api('PATCH', `/chats/${chatId}/preferences`, {
		token: ann.token,
		body: { pinned: true, muted: true, archived: true },
	});
	assert.equal(patched.status, 200);
	assert.equal(patched.body.chat.isPinned, true);
	assert.equal(patched.body.chat.isMuted, true);
	assert.equal(patched.body.chat.isArchived, true);

	const eventPayload = await liveEvent;
	assert.equal(eventPayload.chatId, chatId);
	assert.equal(eventPayload.chat.isPinned, true);
	assert.equal(eventPayload.chat.isMuted, true);
	assert.equal(eventPayload.chat.isArchived, true);

	// Reload via GET /chats for Ann: preferences persist
	const annChats = (await t.api('GET', '/chats', { token: ann.token })).body.chats;
	const annChat = annChats.find((c) => c._id === chatId);
	assert.equal(annChat.isPinned, true);
	assert.equal(annChat.isMuted, true);
	assert.equal(annChat.isArchived, true);

	// Bob does not see Ann's pin, mute, or archive state
	const bobChats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	const bobChat = bobChats.find((c) => c._id === chatId);
	assert.equal(bobChat.isPinned, false);
	assert.equal(bobChat.isMuted, false);
	assert.equal(bobChat.isArchived, false);

	// Toggle back off cleanly
	const reset = await t.api('PATCH', `/chats/${chatId}/preferences`, {
		token: ann.token,
		body: { pinned: false, muted: false, archived: false },
	});
	assert.equal(reset.status, 200);
	assert.equal(reset.body.chat.isPinned, false);
	assert.equal(reset.body.chat.isMuted, false);
	assert.equal(reset.body.chat.isArchived, false);
});