const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
});
after(() => t.stop());

test('registering twice with the same email is refused; wrong password is refused', async () => {
	const dup = await t.api('POST', '/auth/register', { body: { name: 'Ann', email: 'ann@test.dev', password: 'password123' } });
	assert.equal(dup.status, 409);
	const bad = await t.api('POST', '/auth/login', { body: { email: 'ann@test.dev', password: 'nope-nope-nope' } });
	assert.equal(bad.status, 401);
});

test('routes need a login', async () => {
	assert.equal((await t.api('GET', '/chats')).status, 401);
});

test('opening a chat is idempotent: one chat per pair, whoever opens it', async () => {
	const first = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(first.status, 201);
	chatId = first.body.chat._id;
	const again = await t.api('POST', '/chats', { token: bob.token, body: { userId: ann.user._id } });
	assert.equal(again.status, 200);
	assert.equal(again.body.chat._id, chatId);
	assert.equal((await t.api('POST', '/chats', { token: ann.token, body: { userId: ann.user._id } })).status, 400);
});

test('a text message reaches the receiver live, with sent -> delivered -> read ticks for the sender', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f000000000000000000001';

	const received = t.waitFor(b, 'newMessageReceived');
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: '  hello Bob  ', _id: id });
	const [got, echoed] = await Promise.all([received, sent]);
	assert.equal(got._id, id);
	assert.equal(got.content, 'hello Bob');
	assert.equal(got.sender, ann.user._id);
	assert.equal(echoed._id, id);

	const delivered = t.waitFor(a, 'messages_status');
	b.emit('message_delivered', { chatId, messageIds: [id] });
	assert.deepEqual(await delivered, { chatId, messageIds: [id], status: 'delivered' });

	const read = t.waitFor(a, 'messages_status');
	b.emit('messages_read', { chatId, messageIds: [id] });
	assert.equal((await read).status, 'read');

	// status never goes backwards
	b.emit('message_delivered', { chatId, messageIds: [id] });
	await new Promise((r) => setTimeout(r, 150));
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages[0].status, 'read');
});

test('sending the same message id twice stores it once', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000002';
	const ack1 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	const ack2 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	assert.equal(ack1.ok && ack2.ok, true);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === id).length, 1);
});

test('empty, over-long and outsider messages are refused', async () => {
	const c = await t.socketFor(cat.token);
	const empty = await new Promise((r) => c.emit('newMessage', { chatId, message: '   ' }, r));
	assert.equal(empty.ok, false);
	const outsider = await new Promise((r) => c.emit('newMessage', { chatId, message: 'let me in' }, r));
	assert.equal(outsider.ok, false);
	const long = await new Promise((r) => c.emit('newMessage', { chatId, message: 'x'.repeat(4001) }, r));
	assert.equal(long.ok, false);
});

test('an outsider cannot read a chat or its messages', async () => {
	assert.equal((await t.api('GET', `/chats/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('PUT', `/messages/read/${chatId}`, { token: cat.token })).status, 404);
});

test('chat list shows the last message and the unread count; marking read clears it', async () => {
	let list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list.length, 1);
	assert.equal(list[0].partner._id, ann.user._id);
	assert.equal(list[0].lastMessage.content, 'twice');
	assert.equal(list[0].unreadCount, 1); // "twice" arrived; "hello Bob" was read
	await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });
	list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list[0].unreadCount, 0);
});

test('messages come in pages, oldest first, with a "before" cursor', async () => {
	const a = await t.socketFor(ann.token);
	for (let i = 1; i <= 5; i++) await new Promise((r) => a.emit('newMessage', { chatId, message: `m${i}` }, r));
	const page1 = (await t.api('GET', `/messages/${chatId}?limit=3`, { token: ann.token })).body;
	assert.deepEqual(page1.messages.map((m) => m.content), ['m3', 'm4', 'm5']);
	assert.equal(page1.hasMore, true);
	const page2 = (await t.api('GET', `/messages/${chatId}?limit=3&before=${page1.messages[0]._id}`, { token: ann.token })).body;
	assert.deepEqual(page2.messages.map((m) => m.content), ['twice', 'm1', 'm2']);
});

test('typing is passed to the other person only', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const typing = t.waitFor(b, 'typing');
	a.emit('typing', { chatId });
	assert.deepEqual(await typing, { chatId, senderId: ann.user._id });
});

test('attachments: upload to Cloudinary, share, and refuse a file a browser could run', async () => {
	const b = await t.socketFor(bob.token);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const msg = await received;
	assert.equal(msg.attachments[0].name, 'notes.txt');
	assert.equal(msg.attachments[0].kind, 'file');
	assert.match(msg.attachments[0].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/raw\/upload\//);
	assert.equal(msg.attachments[0].url.startsWith('/uploads/'), false);

	const evil = new FormData();
	evil.append('chatId', chatId);
	evil.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
	const bad = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: evil });
	assert.equal(bad.status, 400);
});

test('multiple images with caption are saved to Cloudinary, delivered live, and shown in chat list preview', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f000000000000000000099';
	const uploadsBefore = t.cloudinaryUploads.length;
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('id', id);
	form.append('content', '  Sunset & mountains  ');
	form.append('files', new Blob(['img1'], { type: 'image/png' }), 'sunset.png');
	form.append('files', new Blob(['img2'], { type: 'image/jpeg' }), 'mountains.jpg');

	const sent = t.waitFor(a, 'messageSent');
	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const created = (await res.json()).message;
	const [echoed, got] = await Promise.all([sent, received]);

	assert.equal(t.cloudinaryUploads.length - uploadsBefore, 2);
	assert.equal(t.cloudinaryUploads[uploadsBefore].options.resource_type, 'image');
	assert.equal(t.cloudinaryUploads[uploadsBefore + 1].options.resource_type, 'image');

	for (const m of [created, echoed, got]) {
		assert.equal(m._id, id);
		assert.equal(m.content, 'Sunset & mountains');
		assert.equal(m.attachments.length, 2);
		assert.equal(m.attachments[0].kind, 'image');
		assert.equal(m.attachments[0].name, 'sunset.png');
		assert.match(m.attachments[0].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\//);
		assert.equal(m.attachments[1].kind, 'image');
		assert.equal(m.attachments[1].name, 'mountains.jpg');
		assert.match(m.attachments[1].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\//);
	}

	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chats[0].lastMessage._id, id);
	assert.equal(chats[0].lastMessage.content, 'Sunset & mountains');
	assert.equal(chats[0].lastMessage.hasAttachments, true);

	const history = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const saved = history.find((m) => m._id === id);
	assert.equal(saved.content, 'Sunset & mountains');
	assert.equal(saved.attachments.length, 2);
	assert.match(saved.attachments[0].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\//);
});

test('audio and video attachments upload via Cloudinary video resource type', async () => {
	const b = await t.socketFor(bob.token);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['audio-bytes'], { type: 'audio/webm' }), 'voice.webm');
	form.append('files', new Blob(['video-bytes'], { type: 'video/mp4' }), 'clip.mp4');

	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const msg = await received;
	assert.equal(msg.attachments[0].kind, 'audio');
	assert.match(msg.attachments[0].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/video\/upload\//);
	assert.equal(msg.attachments[1].kind, 'video');
	assert.match(msg.attachments[1].url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/video\/upload\//);
});

test('image upload validation rejects svg, over-long caption, too many files, and outsiders without calling Cloudinary', async () => {
	const uploadsBefore = t.cloudinaryUploads.length;

	const svgForm = new FormData();
	svgForm.append('chatId', chatId);
	svgForm.append('files', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'bad.svg');
	assert.equal((await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: svgForm })).status, 400);

	const longCaption = new FormData();
	longCaption.append('chatId', chatId);
	longCaption.append('content', 'a'.repeat(4001));
	longCaption.append('files', new Blob(['img'], { type: 'image/png' }), 'ok.png');
	assert.equal((await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: longCaption })).status, 400);

	const tooMany = new FormData();
	tooMany.append('chatId', chatId);
	for (let i = 0; i < 7; i++) tooMany.append('files', new Blob(['img'], { type: 'image/png' }), `img-${i}.png`);
	assert.equal((await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: tooMany })).status, 400);

	const outsider = new FormData();
	outsider.append('chatId', chatId);
	outsider.append('content', 'sneaky');
	outsider.append('files', new Blob(['img'], { type: 'image/png' }), 'pic.png');
	assert.equal((await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${cat.token}` }, body: outsider })).status, 404);

	assert.equal(t.cloudinaryUploads.length, uploadsBefore);
});

test('Cloudinary failure rolls back partial batch uploads and missing credentials return 500 safely', async () => {
	const destroysBefore = t.cloudinaryDestroys.length;
	t.failUploadOnCall(2);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['img1'], { type: 'image/png' }), 'one.png');
	form.append('files', new Blob(['img2'], { type: 'image/png' }), 'two.png');
	const failed = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(failed.status, 502);
	assert.equal(t.cloudinaryDestroys.length - destroysBefore, 1);

	const prevSecret = process.env.CLOUDINARY_API_SECRET;
	process.env.CLOUDINARY_API_SECRET = '';
	try {
		const noCreds = new FormData();
		noCreds.append('chatId', chatId);
		noCreds.append('files', new Blob(['img1'], { type: 'image/png' }), 'one.png');
		const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: noCreds });
		assert.equal(res.status, 500);
		const body = await res.json();
		assert.equal(body.success, false);
		assert.equal(body.message.includes('CLOUDINARY_'), false);
	} finally {
		process.env.CLOUDINARY_API_SECRET = prevSecret;
	}
});

test('a socket without a valid token is refused', async () => {
	await assert.rejects(t.socketFor('not-a-token'));
});
