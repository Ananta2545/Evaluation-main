const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

// B2: message reactions — one per person per message, changeable, removable, live for both people, kept after reload.
// Every test sets up its own reaction state first, so tests pass in any order.
let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	const a = await t.socketFor(ann.token);
	messageId = '65f0000000000000000000aa';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to me', _id: messageId }, r));
});
after(() => t.stop());

const react = (token, emoji, id = messageId, chat = chatId) => t.api('PUT', `/messages/${id}/reaction`, { token, body: { chatId: chat, emoji } });
// Known starting point for a test: nobody reacting, then exactly the given entries
const resetReactions = async (entries = []) => {
	await react(ann.token, null);
	await react(bob.token, null);
	for (const [who, emoji] of entries) await react(who.token, emoji);
};
const storedMessage = async () => {
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	return body.messages.find((m) => m._id === messageId);
};
const storedReactions = async () => (await storedMessage()).reactions;

test('reacting reaches the other person live and survives a reload', async () => {
	await resetReactions();
	const b = await t.socketFor(bob.token);
	const live = t.waitFor(b, 'messageReaction');
	const res = await react(bob.token, '❤️');
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	const event = await live;
	assert.deepEqual(event.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.equal(event.actorId, bob.user._id);
	assert.equal(event.reactionsRev, res.body.reactionsRev); // HTTP and socket agree on the revision
	assert.deepEqual(await storedReactions(), [{ user: bob.user._id, emoji: '❤️' }]);
});

test('changing a reaction replaces it: still one entry per person', async () => {
	await resetReactions([[bob, '❤️']]);
	const res = await react(bob.token, '😂');
	assert.deepEqual(res.body.reactions, [{ user: bob.user._id, emoji: '😂' }]);
	assert.deepEqual(await storedReactions(), [{ user: bob.user._id, emoji: '😂' }]);
});

test('both people can react with the same emoji (the count is two)', async () => {
	await resetReactions([[bob, '😂']]);
	const res = await react(ann.token, '😂');
	assert.equal(res.body.reactions.length, 2);
	assert.deepEqual(
		res.body.reactions.map((r) => r.emoji),
		['😂', '😂']
	);
});

test('removing a reaction with emoji: null leaves the other person\'s alone', async () => {
	await resetReactions([
		[ann, '😂'],
		[bob, '❤️'],
	]);
	const res = await react(bob.token, null);
	assert.deepEqual(res.body.reactions, [{ user: ann.user._id, emoji: '😂' }]);
	// removing again is a no-op, not an error
	assert.equal((await react(bob.token, null)).status, 200);
	assert.deepEqual(await storedReactions(), [{ user: ann.user._id, emoji: '😂' }]);
});

test('only the offered emojis are accepted', async () => {
	await resetReactions([[ann, '😂']]);
	assert.equal((await react(ann.token, '🦄')).status, 400);
	assert.equal((await react(ann.token, 'hello')).status, 400);
	assert.equal((await react(ann.token, 42)).status, 400);
	assert.deepEqual(await storedReactions(), [{ user: ann.user._id, emoji: '😂' }]);
});

test('a stranger cannot react, and a message from another chat is not found', async () => {
	await resetReactions();
	assert.equal((await react(cat.token, '👍')).status, 404);
	const otherChat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
	assert.equal((await react(ann.token, '👍', messageId, otherChat)).status, 404);
	assert.equal((await react(ann.token, '👍', '65f0000000000000000000ff')).status, 404);
	assert.equal((await react(ann.token, '👍', 'not-an-id')).status, 404);
});

test('reacting needs a login', async () => {
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { body: { chatId, emoji: '👍' } })).status, 401);
});

test('a missing emoji or chatId is refused, not treated as removal', async () => {
	await resetReactions([[ann, '😂']]);
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { chatId } })).status, 400);
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '👍' } })).status, 400);
	assert.deepEqual(await storedReactions(), [{ user: ann.user._id, emoji: '😂' }]);
});

test('a request with no JSON body is a clean 400, not a 500', async () => {
	const res = await fetch(`${t.url}/api/messages/${messageId}/reaction`, {
		method: 'PUT',
		headers: { Authorization: `Bearer ${ann.token}` },
	});
	assert.equal(res.status, 400);
});

test('the actor\'s own apps get the live event too (two tabs stay in sync)', async () => {
	await resetReactions();
	const a = await t.socketFor(ann.token);
	const live = t.waitFor(a, 'messageReaction');
	await react(ann.token, '🙏');
	const event = await live;
	assert.equal(event.actorId, ann.user._id);
	assert.deepEqual(event.reactions, [{ user: ann.user._id, emoji: '🙏' }]);
});

test('parallel reactions from the same person still leave exactly one entry', async () => {
	await resetReactions([[ann, '🙏']]);
	await Promise.all([react(bob.token, '❤️'), react(bob.token, '😮'), react(bob.token, '👍')]);
	const stored = await storedReactions();
	assert.equal(stored.filter((r) => r.user === bob.user._id).length, 1);
	assert.equal(stored.filter((r) => r.user === ann.user._id).length, 1);
});

test('each change bumps the revision, and an older reply arriving late is ignored', async () => {
	await resetReactions();
	const first = await react(bob.token, '❤️');
	const second = await react(ann.token, '😂');
	assert.equal(second.body.reactionsRev, first.body.reactionsRev + 1);
	assert.equal((await storedMessage()).reactionsRev, second.body.reactionsRev);
	// The exact rule the client applies (client/src/utils/reactions.js): newer first, then the slow older
	// reply — the older one must not wipe Ann's reaction that arrived meanwhile.
	const { applyReactions } = await import('../../client/src/utils/reactions.js');
	let shown = { _id: messageId, reactions: [], reactionsRev: 0 };
	shown = applyReactions(shown, second.body.reactions, second.body.reactionsRev);
	shown = applyReactions(shown, first.body.reactions, first.body.reactionsRev);
	assert.equal(shown.reactions.length, 2);
	assert.equal(shown.reactionsRev, second.body.reactionsRev);
});
