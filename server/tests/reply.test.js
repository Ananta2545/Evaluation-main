const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, cat, chatId, otherChatId, originalId;

const sendText = (socket, payload) => new Promise((r) => socket.emit('newMessage', payload, r));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
});
after(() => t.stop());

test('a reply reaches the other person live with a quoted preview of the original', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	originalId = '65f000000000000000000101';
	assert.equal((await sendText(a, { chatId, message: 'the meeting moved to 3pm', _id: originalId })).ok, true);

	const received = t.waitFor(a, 'newMessageReceived');
	const ack = await sendText(b, { chatId, message: 'works for me', _id: '65f000000000000000000102', replyTo: originalId });
	assert.equal(ack.ok, true);
	const got = await received;
	assert.equal(got.content, 'works for me');
	assert.equal(got.replyTo._id, originalId);
	assert.equal(got.replyTo.sender, ann.user._id);
	assert.equal(got.replyTo.content, 'the meeting moved to 3pm');
	assert.equal(got.replyTo.deleted, false);
});

test('the reply preview is still there on a fresh fetch (reload)', async () => {
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	const reply = body.messages.find((m) => m.content === 'works for me');
	assert.equal(reply.replyTo._id, originalId);
	assert.equal(reply.replyTo.content, 'the meeting moved to 3pm');
	const plain = body.messages.find((m) => m._id === originalId);
	assert.equal(plain.replyTo, null);
});

test('replying to a message from another chat is refused and nothing is stored', async () => {
	const a = await t.socketFor(ann.token);
	// A message in the Ann/Cat chat, quoted into the Ann/Bob chat
	assert.equal((await sendText(a, { chatId: otherChatId, message: 'secret plans', _id: '65f000000000000000000103' })).ok, true);
	const ack = await sendText(a, { chatId, message: 'quoting across chats', replyTo: '65f000000000000000000103' });
	assert.equal(ack.ok, false);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.some((m) => m.content === 'quoting across chats'), false);
	// A made-up id is refused the same way
	assert.equal((await sendText(a, { chatId, message: 'quoting nothing', replyTo: '65f000000000000000000999' })).ok, false);
});

test('a non-participant cannot reply into a chat they are not in', async () => {
	const c = await t.socketFor(cat.token);
	const ack = await sendText(c, { chatId, message: 'let me in', replyTo: originalId });
	assert.equal(ack.ok, false);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.some((m) => m.content === 'let me in'), false);
});

test('attachments: replying with a file, and replying to a file', async () => {
	const b = await t.socketFor(bob.token);
	// Ann sends a file as a reply to Bob's message
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('replyTo', '65f000000000000000000102');
	form.append('files', new Blob(['agenda'], { type: 'text/plain' }), 'agenda.txt');
	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const fileMsg = (await res.json()).message;
	assert.equal(fileMsg.replyTo._id, '65f000000000000000000102');
	assert.equal((await received).replyTo.content, 'works for me');

	// Bob replies to that file message: the preview says it has an attachment
	const a = await t.socketFor(ann.token);
	const gotReply = t.waitFor(a, 'newMessageReceived');
	assert.equal((await sendText(b, { chatId, message: 'got the agenda', replyTo: fileMsg._id })).ok, true);
	const preview = (await gotReply).replyTo;
	assert.equal(preview.hasAttachments, true);
	assert.equal(preview.attachmentName, 'agenda.txt');

	// A file reply quoting another chat is refused
	const bad = new FormData();
	bad.append('chatId', chatId);
	bad.append('replyTo', '65f000000000000000000103');
	bad.append('files', new Blob(['x'], { type: 'text/plain' }), 'x.txt');
	const refused = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: bad });
	assert.equal(refused.status, 400);
});

test('a reply whose original was deleted previews as deleted, not broken', async () => {
	await Message.deleteOne({ _id: originalId });
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const reply = body.messages.find((m) => m.content === 'works for me');
	assert.equal(reply.replyTo._id, originalId);
	assert.equal(reply.replyTo.deleted, true);
	assert.equal(reply.replyTo.content, '');
});
