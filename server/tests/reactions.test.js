const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, messageId;

const reactionsOf = async (token) => {
	const { body } = await t.api('GET', `/messages/${chatId}`, { token });
	return body.messages.find((m) => m._id === messageId).reactions;
};

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	const a = await t.socketFor(ann.token);
	messageId = '65f0000000000000000000aa';
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: 'react to me', _id: messageId }, r));
	assert.equal(ack.ok, true);
});
after(() => t.stop());

test('a reaction reaches the other person live and survives a reload', async () => {
	const b = await t.socketFor(bob.token);
	const live = t.waitFor(b, 'messageReaction');
	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '❤️' } });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.reactions, [{ user: ann.user._id, emoji: '❤️' }]);

	const event = await live;
	assert.equal(event.chatId, chatId);
	assert.equal(event.messageId, messageId);
	assert.deepEqual(event.reactions, [{ user: ann.user._id, emoji: '❤️' }]);

	// after a reload both people read the same list from the message DTO
	assert.deepEqual(await reactionsOf(bob.token), [{ user: ann.user._id, emoji: '❤️' }]);
});

test('both people can react; reacting again changes mine instead of adding a second', async () => {
	await t.api('PUT', `/messages/${messageId}/reaction`, { token: bob.token, body: { emoji: '❤️' } });
	let reactions = await reactionsOf(ann.token);
	assert.equal(reactions.length, 2);
	assert.equal(reactions.filter((r) => r.emoji === '❤️').length, 2); // the count the chips show

	const res = await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji: '😂' } });
	assert.equal(res.status, 200);
	reactions = await reactionsOf(bob.token);
	assert.equal(reactions.length, 2); // still one per person
	assert.deepEqual(
		reactions.map((r) => r.emoji).sort(),
		['❤️', '😂']
	);
});

test('removing my reaction leaves the other person\'s, and removing twice is fine', async () => {
	const b = await t.socketFor(bob.token);
	const live = t.waitFor(b, 'messageReaction');
	const res = await t.api('DELETE', `/messages/${messageId}/reaction`, { token: ann.token });
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
	assert.deepEqual((await live).reactions, [{ user: bob.user._id, emoji: '❤️' }]);

	const again = await t.api('DELETE', `/messages/${messageId}/reaction`, { token: ann.token });
	assert.equal(again.status, 200);
	assert.deepEqual(await reactionsOf(ann.token), [{ user: bob.user._id, emoji: '❤️' }]);
});

test('only participants may react, only allowlisted emojis, and strangers learn nothing', async () => {
	// an outsider gets the same 404 as for a message that does not exist
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`, { token: cat.token })).status, 404);
	assert.equal((await t.api('PUT', '/messages/65f0000000000000000000ff/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('PUT', '/messages/not-an-id/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 404);

	// arbitrary text is not a reaction, however it is dressed up
	for (const emoji of ['🔥', 'hello', '', '<script>alert(1)</script>', 42, null]) {
		assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { token: ann.token, body: { emoji } })).status, 400, `emoji: ${emoji}`);
	}

	// and a login is required at all
	assert.equal((await t.api('PUT', `/messages/${messageId}/reaction`, { body: { emoji: '👍' } })).status, 401);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reaction`)).status, 401);

	// none of the refused attempts changed anything
	assert.deepEqual(await reactionsOf(ann.token), [{ user: bob.user._id, emoji: '❤️' }]);
});

test('reactions work on attachment messages too', async () => {
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const { message } = await res.json();
	assert.deepEqual(message.reactions, []);

	const reacted = await t.api('PUT', `/messages/${message._id}/reaction`, { token: bob.token, body: { emoji: '🙏' } });
	assert.equal(reacted.status, 200);
	assert.deepEqual(reacted.body.reactions, [{ user: bob.user._id, emoji: '🙏' }]);
});
