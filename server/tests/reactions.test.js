const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, chat;

before(async () => {
	t = await startTestServer();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
	chat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat;
});
after(() => t.stop());

const react = (socket, chatId, messageId, emoji) =>
	new Promise((resolve) => {
		socket.emit('reactToMessage', { chatId, messageId, emoji }, (res) => resolve(res));
	});

const messagesOf = async (token) =>
	(await t.api('GET', `/messages/${chat._id}`, { token })).body.messages;

test('reactions show live for both people, one per person, and survive a reload', async () => {
	const original = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'React to me' });
	const annSocket = await t.socketFor(ann.token);
	const bobSocket = await t.socketFor(bob.token);

	const bobSeesFirst = t.waitFor(bobSocket, 'messageReaction');
	const first = await react(annSocket, chat._id, String(original._id), '👍');
	assert.equal(first.ok, true);
	assert.deepEqual(first.message.reactions, [
		{ emoji: '👍', count: 1, users: [String(ann.user._id)] },
	]);
	assert.deepEqual((await bobSeesFirst).reactions, first.message.reactions);

	// Changing my reaction replaces it, it does not stack up
	const bobSeesChange = t.waitFor(bobSocket, 'messageReaction');
	const changed = await react(annSocket, chat._id, String(original._id), '❤️');
	assert.deepEqual(changed.message.reactions, [
		{ emoji: '❤️', count: 1, users: [String(ann.user._id)] },
	]);
	await bobSeesChange;

	// The other person adds their own reaction; each emoji has a count
	const annSeesBob = t.waitFor(annSocket, 'messageReaction');
	const added = await react(bobSocket, chat._id, String(original._id), '😂');
	assert.equal(added.ok, true);
	await annSeesBob;

	const reloaded = (await messagesOf(bob.token)).find((m) => m._id === String(original._id));
	assert.deepEqual(reloaded.reactions, [
		{ emoji: '❤️', count: 1, users: [String(ann.user._id)] },
		{ emoji: '😂', count: 1, users: [String(bob.user._id)] },
	]);
});

test('an empty emoji removes my reaction, and an outsider cannot react', async () => {
	const original = await Message.create({ chat: chat._id, sender: bob.user._id, content: 'Remove test' });
	const annSocket = await t.socketFor(ann.token);
	await react(annSocket, chat._id, String(original._id), '🎉');
	await react(annSocket, chat._id, String(original._id), '');
	const afterRemoval = (await messagesOf(ann.token)).find((m) => m._id === String(original._id));
	assert.deepEqual(afterRemoval.reactions, []);

	const outsider = await t.register('Cat');
	const outsiderSocket = await t.socketFor(outsider.token);
	const denied = await react(outsiderSocket, chat._id, String(original._id), '👍');
	assert.equal(denied.ok, false);
	assert.equal(
		(await t.api('PUT', `/messages/${original._id}/reaction`, { token: outsider.token, body: { emoji: '👍' } })).status,
		404,
	);
});
