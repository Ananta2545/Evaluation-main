
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const mongoose = require('mongoose');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [
		await t.register('Ann'),
		await t.register('Bob'),
		await t.register('Cat'),
	];
});

after(() => t.stop());

test('registering twice with the same email is refused; wrong password is refused', async () => {
	const dup = await t.api('POST', '/auth/register', {
		body: {
			name: 'Ann',
			email: 'ann@test.dev',
			password: 'password123',
		},
	});

	assert.equal(dup.status, 409);

	const bad = await t.api('POST', '/auth/login', {
		body: {
			email: 'ann@test.dev',
			password: 'nope-nope-nope',
		},
	});

	assert.equal(bad.status, 401);
});

test('routes need a login', async () => {
	assert.equal((await t.api('GET', '/chats')).status, 401);
});

test('opening a chat is idempotent: one chat per pair, whoever opens it', async () => {
	const first = await t.api('POST', '/chats', {
		token: ann.token,
		body: { userId: bob.user._id },
	});

	assert.equal(first.status, 201);
	chatId = first.body.chat._id;

	const again = await t.api('POST', '/chats', {
		token: bob.token,
		body: { userId: ann.user._id },
	});

	assert.equal(again.status, 200);
	assert.equal(again.body.chat._id, chatId);

	assert.equal(
		(await t.api('POST', '/chats', {
			token: ann.token,
			body: { userId: ann.user._id },
		})).status,
		400
	);
});

test('a text message reaches the receiver live, with sent -> delivered -> read ticks for the sender', async () => {
	const [a, b] = [
		await t.socketFor(ann.token),
		await t.socketFor(bob.token),
	];

	const id = '65f000000000000000000001';

	const received = t.waitFor(b, 'newMessageReceived');
	const sent = t.waitFor(a, 'messageSent');

	a.emit('newMessage', {
		chatId,
		message: '  hello Bob  ',
		_id: id,
	});

	const [got, echoed] = await Promise.all([received, sent]);

	assert.equal(got._id, id);
	assert.equal(got.content, 'hello Bob');
	assert.equal(got.sender, ann.user._id);
	assert.equal(echoed._id, id);

	const delivered = t.waitFor(a, 'messages_status');

	b.emit('message_delivered', {
		chatId,
		messageIds: [id],
	});

	assert.deepEqual(await delivered, {
		chatId,
		messageIds: [id],
		status: 'delivered',
	});

	const read = t.waitFor(a, 'messages_status');

	b.emit('messages_read', {
		chatId,
		messageIds: [id],
	});

	assert.equal((await read).status, 'read');

	// Status never goes backwards
	b.emit('message_delivered', {
		chatId,
		messageIds: [id],
	});

	await new Promise((r) => setTimeout(r, 150));

	const { body } = await t.api('GET', `/messages/${chatId}`, {
		token: ann.token,
	});

	assert.equal(body.messages[0].status, 'read');
});

test('sending the same message id twice stores it once', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000002';

	const ack1 = await new Promise((r) =>
		a.emit('newMessage', {
			chatId,
			message: 'twice',
			_id: id,
		}, r)
	);

	const ack2 = await new Promise((r) =>
		a.emit('newMessage', {
			chatId,
			message: 'twice',
			_id: id,
		}, r)
	);

	assert.equal(ack1.ok && ack2.ok, true);

	const { body } = await t.api('GET', `/messages/${chatId}`, {
		token: ann.token,
	});

	assert.equal(
		body.messages.filter((m) => m._id === id).length,
		1
	);
});

test('empty, over-long and outsider messages are refused', async () => {
	const c = await t.socketFor(cat.token);

	const empty = await new Promise((r) =>
		c.emit('newMessage', {
			chatId,
			message: '   ',
		}, r)
	);

	assert.equal(empty.ok, false);

	const outsider = await new Promise((r) =>
		c.emit('newMessage', {
			chatId,
			message: 'let me in',
		}, r)
	);

	assert.equal(outsider.ok, false);

	const long = await new Promise((r) =>
		c.emit('newMessage', {
			chatId,
			message: 'x'.repeat(4001),
		}, r)
	);

	assert.equal(long.ok, false);
});

test('an outsider cannot read a chat or its messages', async () => {
	assert.equal(
		(await t.api('GET', `/chats/${chatId}`, {
			token: cat.token,
		})).status,
		404
	);

	assert.equal(
		(await t.api('GET', `/messages/${chatId}`, {
			token: cat.token,
		})).status,
		404
	);

	assert.equal(
		(await t.api('PUT', `/messages/read/${chatId}`, {
			token: cat.token,
		})).status,
		404
	);
});

test('chat list shows the last message and the unread count; marking read clears it', async () => {
	let list = (await t.api('GET', '/chats', {
		token: bob.token,
	})).body.chats;

	assert.equal(list.length, 1);
	assert.equal(list[0].partner._id, ann.user._id);
	assert.equal(list[0].lastMessage.content, 'twice');
	assert.equal(list[0].unreadCount, 1);

	await t.api('PUT', `/messages/read/${chatId}`, {
		token: bob.token,
	});

	list = (await t.api('GET', '/chats', {
		token: bob.token,
	})).body.chats;

	assert.equal(list[0].unreadCount, 0);
});

test('messages come in pages, oldest first, with a "before" cursor', async () => {
	const a = await t.socketFor(ann.token);

	for (let i = 1; i <= 5; i++) {
		await new Promise((r) =>
			a.emit('newMessage', {
				chatId,
				message: `m${i}`,
			}, r)
		);
	}

	const page1 = (await t.api(
		'GET',
		`/messages/${chatId}?limit=3`,
		{ token: ann.token }
	)).body;

	assert.deepEqual(
		page1.messages.map((m) => m.content),
		['m3', 'm4', 'm5']
	);

	assert.equal(page1.hasMore, true);

	const page2 = (await t.api(
		'GET',
		`/messages/${chatId}?limit=3&before=${page1.messages[0]._id}`,
		{ token: ann.token }
	)).body;

	assert.deepEqual(
		page2.messages.map((m) => m.content),
		['twice', 'm1', 'm2']
	);
});

test('typing is passed to the other person only', async () => {
	const [a, b] = [
		await t.socketFor(ann.token),
		await t.socketFor(bob.token),
	];

	const typing = t.waitFor(b, 'typing');

	a.emit('typing', { chatId });

	assert.deepEqual(await typing, {
		chatId,
		senderId: ann.user._id,
	});
});

test('attachments: upload, share, and refuse a file a browser could run', async () => {
	const b = await t.socketFor(bob.token);

	const form = new FormData();

	form.append('chatId', chatId);
	form.append(
		'files',
		new Blob(['hello'], { type: 'text/plain' }),
		'notes.txt'
	);

	const received = t.waitFor(b, 'newMessageReceived');

	const res = await fetch(
		`${t.url}/api/messages/attachments`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${ann.token}`,
			},
			body: form,
		}
	);

	assert.equal(res.status, 201);

	const msg = await received;

	assert.equal(msg.attachments[0].name, 'notes.txt');
	assert.equal(msg.attachments[0].kind, 'file');

	assert.equal(
		(await fetch(`${t.url}${msg.attachments[0].url}`)).status,
		200
	);

	const evil = new FormData();

	evil.append('chatId', chatId);
	evil.append(
		'files',
		new Blob(
			['<script>alert(1)</script>'],
			{ type: 'text/html' }
		),
		'x.html'
	);

	const bad = await fetch(
		`${t.url}/api/messages/attachments`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${ann.token}`,
			},
			body: evil,
		}
	);

	assert.equal(bad.status, 400);
});

test('a socket without a valid token is refused', async () => {
	await assert.rejects(t.socketFor('not-a-token'));
});

// --------------------------------------------------
// B4: Edit a message
// --------------------------------------------------

let editableMessageId;

test('B4: sender can edit a message and both users receive the change live', async () => {
	const [a, b] = [
		await t.socketFor(ann.token),
		await t.socketFor(bob.token),
	];

	const received = t.waitFor(b, 'newMessageReceived');

	a.emit('newMessage', {
		chatId,
		message: 'Original message',
	});

	const original = await received;

	editableMessageId = original._id;

	const senderEdited = t.waitFor(a, 'messageEdited');
	const receiverEdited = t.waitFor(b, 'messageEdited');

	const [response, senderEvent, receiverEvent] =
		await Promise.all([
			t.api(
				'PATCH',
				`/messages/${chatId}/${editableMessageId}`,
				{
					token: ann.token,
					body: { content: 'Updated message' },
				}
			),
			senderEdited,
			receiverEdited,
		]);

	assert.equal(response.status, 200);
	assert.equal(response.body.success, true);

	const updated = response.body.message;

	assert.equal(updated._id, editableMessageId);
	assert.equal(updated.content, 'Updated message');
	assert.equal(updated.sender, original.sender);
	assert.equal(updated.chat, original.chat);
	assert.equal(updated.createdAt, original.createdAt);
	assert.equal(updated.status, original.status);
	assert.ok(updated.editedAt);

	assert.equal(senderEvent._id, editableMessageId);
	assert.equal(senderEvent.content, 'Updated message');
	assert.ok(senderEvent.editedAt);

	assert.equal(receiverEvent._id, editableMessageId);
	assert.equal(receiverEvent.content, 'Updated message');
	assert.ok(receiverEvent.editedAt);
});

test('B4: edited message persists in the database', async () => {
	const stored = await Message.findById(editableMessageId);

	assert.ok(stored);
	assert.equal(stored.content, 'Updated message');
	assert.ok(stored.editedAt);

	for (const token of [ann.token, bob.token]) {
		const response = await t.api(
			'GET',
			`/messages/${chatId}`,
			{ token }
		);

		assert.equal(response.status, 200);

		const message = response.body.messages.find(
			(m) => m._id === editableMessageId
		);

		assert.ok(message);
		assert.equal(message.content, 'Updated message');
		assert.ok(message.editedAt);
	}
});

test('B4: chat list preview reflects the edited latest message', async () => {
	for (const token of [ann.token, bob.token]) {
		const response = await t.api('GET', '/chats', {
			token,
		});

		assert.equal(response.status, 200);

		const chat = response.body.chats.find(
			(c) => c._id === chatId
		);

		assert.ok(chat);
		assert.equal(chat.lastMessage.content, 'Updated message');
	}
});

test('B4: receiver cannot edit another user message', async () => {
	const response = await t.api(
		'PATCH',
		`/messages/${chatId}/${editableMessageId}`,
		{
			token: bob.token,
			body: { content: 'Unauthorized edit' },
		}
	);

	assert.equal(response.status, 403);
});

test('B4: outsider cannot edit a message in another chat', async () => {
	const response = await t.api(
		'PATCH',
		`/messages/${chatId}/${editableMessageId}`,
		{
			token: cat.token,
			body: { content: 'Outsider edit' },
		}
	);

	assert.equal(response.status, 404);
});

test('B4: unauthenticated user cannot edit a message', async () => {
	const response = await t.api(
		'PATCH',
		`/messages/${chatId}/${editableMessageId}`,
		{
			body: { content: 'Unauthenticated edit' },
		}
	);

	assert.equal(response.status, 401);
});

test('B4: empty, over-long and invalid content is refused', async () => {
	for (const content of ['', '   ', 'x'.repeat(4001), 123]) {
		const response = await t.api(
			'PATCH',
			`/messages/${chatId}/${editableMessageId}`,
			{
				token: ann.token,
				body: { content },
			}
		);

		assert.equal(response.status, 400);
	}

	const stored = await Message.findById(editableMessageId);

	assert.equal(stored.content, 'Updated message');
});

test('B4: invalid and nonexistent message IDs are refused', async () => {
	const invalid = await t.api(
		'PATCH',
		`/messages/${chatId}/invalid-id`,
		{
			token: ann.token,
			body: { content: 'Updated text' },
		}
	);

	assert.equal(invalid.status, 400);

	const missingId = new mongoose.Types.ObjectId().toString();

	const missing = await t.api(
		'PATCH',
		`/messages/${chatId}/${missingId}`,
		{
			token: ann.token,
			body: { content: 'Updated text' },
		}
	);

	assert.equal(missing.status, 404);
});

test('B4: editing an earlier message does not replace the latest chat preview', async () => {
	const [a, b] = [
		await t.socketFor(ann.token),
		await t.socketFor(bob.token),
	];

	const received = t.waitFor(b, 'newMessageReceived');

	a.emit('newMessage', {
		chatId,
		message: 'Newest message',
	});

	await received;

	const response = await t.api(
		'PATCH',
		`/messages/${chatId}/${editableMessageId}`,
		{
			token: ann.token,
			body: { content: 'Earlier message edited' },
		}
	);

	assert.equal(response.status, 200);
	assert.equal(
		response.body.message.content,
		'Earlier message edited'
	);

	const list = await t.api('GET', '/chats', {
		token: bob.token,
	});

	const chat = list.body.chats.find(
		(c) => c._id === chatId
	);

	assert.ok(chat);
	assert.equal(chat.lastMessage.content, 'Newest message');
});

test('B4: messages older than 15 minutes cannot be edited', async () => {
	// Simulate a message created 16 minutes ago.
	const expiredTime = new Date(
		Date.now() - 16 * 60 * 1000
	);

	const result = await Message.collection.updateOne(
		{
			_id: new mongoose.Types.ObjectId(editableMessageId),
		},
		{
			$set: { createdAt: expiredTime },
		}
	);

	assert.equal(result.matchedCount, 1);

	const response = await t.api(
		'PATCH',
		`/messages/${chatId}/${editableMessageId}`,
		{
			token: ann.token,
			body: { content: 'Expired message edit' },
		}
	);

	assert.equal(response.status, 403);

	const stored = await Message.findById(editableMessageId);

	assert.equal(stored.content, 'Earlier message edited');
});
