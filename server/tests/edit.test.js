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

const edit = (socket, messageId, content) =>
	new Promise((resolve) => {
		socket.emit('editMessage', { chatId: chat._id, messageId: String(messageId), content }, (res) => resolve(res));
	});

const messagesOf = async (token) => (await t.api('GET', `/messages/${chat._id}`, { token })).body.messages;
const chatsOf = async (token) => (await t.api('GET', '/chats', { token })).body.chats;

test('the sender edits text live for both people, it persists, and the chat-list preview updates', async () => {
	const original = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Before edit' });
	const annSocket = await t.socketFor(ann.token);
	const bobSocket = await t.socketFor(bob.token);
	const bobSees = t.waitFor(bobSocket, 'messageEdited');

	const result = await edit(annSocket, original._id, '  After edit  ');
	assert.equal(result.ok, true);
	assert.equal(result.message.content, 'After edit');
	assert.ok(result.message.editedAt);

	const pushed = await bobSees;
	assert.equal(pushed._id, String(original._id));
	assert.equal(pushed.content, 'After edit');
	assert.ok(pushed.editedAt);

	for (const token of [ann.token, bob.token]) {
		const stored = (await messagesOf(token)).find((m) => m._id === String(original._id));
		assert.equal(stored.content, 'After edit');
		assert.ok(stored.editedAt);
		const list = (await chatsOf(token)).find((c) => c._id === chat._id);
		assert.equal(list.lastMessage.content, 'After edit');
	}
});

test('only the sender in the chat can edit, and empty text is refused', async () => {
	const original = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Protected' });
	const bobSocket = await t.socketFor(bob.token);
	const outsider = await t.register('Cat');
	const outsiderSocket = await t.socketFor(outsider.token);
	const annSocket = await t.socketFor(ann.token);

	const byReceiver = await edit(bobSocket, original._id, 'Not mine');
	assert.equal(byReceiver.ok, false);
	assert.match(byReceiver.error, /sender/i);
	const byStranger = await edit(outsiderSocket, original._id, 'Not mine either');
	assert.equal(byStranger.ok, false);
	assert.equal(
		(await t.api('PUT', `/messages/${original._id}`, { token: bob.token, body: { content: 'Nope' } })).status,
		403,
	);
	assert.equal(
		(await t.api('PUT', `/messages/${original._id}`, { token: outsider.token, body: { content: 'Nope' } })).status,
		404,
	);
	assert.equal((await edit(annSocket, original._id, '   ')).ok, false);

	const stored = await Message.findById(original._id).lean();
	assert.equal(stored.content, 'Protected');
	assert.equal(stored.editedAt, null);
});

test('messages older than 15 minutes and deleted messages cannot be edited', async () => {
	const old = await Message.create({ chat: chat._id, sender: ann.user._id, content: 'Too old' });
	// Raw collection update: Mongoose timestamps would otherwise reset createdAt.
	await Message.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } });
	const removed = await Message.create({
		chat: chat._id,
		sender: ann.user._id,
		content: '',
		isDeleted: true,
		deletedAt: new Date(),
	});
	const annSocket = await t.socketFor(ann.token);

	const tooLate = await edit(annSocket, old._id, 'Trying late');
	assert.equal(tooLate.ok, false);
	assert.match(tooLate.error, /15 minutes/i);
	assert.equal((await edit(annSocket, removed._id, 'Trying deleted')).ok, false);

	assert.equal((await Message.findById(old._id).lean()).content, 'Too old');
	assert.equal((await Message.findById(removed._id).lean()).content, '');
});
