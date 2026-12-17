const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
});
after(() => t.stop());

test('emojis made of several code points arrive unchanged, live and after a reload', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const text = 'hi 👋🏽 ❤️ 👨‍👩‍👧 🇮🇳';

	const received = t.waitFor(b, 'newMessageReceived');
	a.emit('newMessage', { chatId, message: text });
	assert.equal((await received).content, text);

	const history = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.equal(history.body.messages.at(-1).content, text);
	const inbox = await t.api('GET', '/chats', { token: bob.token });
	assert.equal(inbox.body.chats[0].lastMessage.content, text);
});

test('a message of emojis over the length limit is refused', async () => {
	const a = await t.socketFor(ann.token);
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: '😀'.repeat(4001) }, r));
	assert.equal(ack.ok, false);
});
