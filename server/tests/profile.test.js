const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { UPLOAD_DIR } = require('../src/middleware/upload');
const { startTestServer } = require('./helpers');

let t, ann, ben, cat, chatId;
const createdUploads = new Set();

const trackUpload = (avatarUrl) => {
	if (typeof avatarUrl === 'string' && avatarUrl.startsWith('/uploads/')) {
		createdUploads.add(path.join(UPLOAD_DIR, path.basename(avatarUrl)));
	}
};

before(async () => {
	t = await startTestServer();
	[ann, ben, cat] = [await t.register('Ann'), await t.register('Ben'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: ben.user._id } });
	assert.equal(chatRes.status, 201);
	chatId = chatRes.body.chat._id;
});

after(async () => {
	for (const filePath of createdUploads) {
		await fs.unlink(filePath).catch(() => {});
	}
	if (t) await t.stop();
});

test('PATCH /users/me requires authentication', async () => {
	const res = await t.api('PATCH', '/users/me', { body: { name: 'Hacker' } });
	assert.equal(res.status, 401);
});

test('user can update name and about without exposing passwordHash or allowing protected field overrides', async () => {
	const res = await t.api('PATCH', '/users/me', {
		token: ann.token,
		body: {
			name: '  Ann Updated  ',
			about: '  Building real-time apps  ',
			email: 'hacked@example.com',
			passwordHash: 'tampered',
			avatarUrl: 'https://evil.example/avatar.png',
			_id: ben.user._id,
		},
	});
	assert.equal(res.status, 200);
	assert.equal(res.body.success, true);
	assert.equal(res.body.user._id, ann.user._id);
	assert.equal(res.body.user.name, 'Ann Updated');
	assert.equal(res.body.user.about, 'Building real-time apps');
	assert.equal(res.body.user.email, 'ann@test.dev');
	assert.equal(res.body.user.avatarUrl, '');
	assert.equal('passwordHash' in res.body.user, false);

	const me = await t.api('GET', '/auth/me', { token: ann.token });
	assert.equal(me.body.user.name, 'Ann Updated');
	assert.equal(me.body.user.about, 'Building real-time apps');
});

test('invalid name or about is rejected', async () => {
	const emptyName = await t.api('PATCH', '/users/me', { token: ann.token, body: { name: '   ' } });
	assert.equal(emptyName.status, 400);

	const longName = await t.api('PATCH', '/users/me', { token: ann.token, body: { name: 'a'.repeat(61) } });
	assert.equal(longName.status, 400);

	const longAbout = await t.api('PATCH', '/users/me', { token: ann.token, body: { about: 'b'.repeat(141) } });
	assert.equal(longAbout.status, 400);
});

test('valid avatar upload succeeds, serves safely, and broadcasts profileUpdated to partners and own sessions', async () => {
	const [annTab2, benTab1, benTab2, catSocket] = await Promise.all([
		t.socketFor(ann.token),
		t.socketFor(ben.token),
		t.socketFor(ben.token),
		t.socketFor(cat.token),
	]);

	let catReceived = false;
	catSocket.on('profileUpdated', () => {
		catReceived = true;
	});

	const annTab2Event = t.waitFor(annTab2, 'profileUpdated');
	const benTab1Event = t.waitFor(benTab1, 'profileUpdated');
	const benTab2Event = t.waitFor(benTab2, 'profileUpdated');

	// Minimal valid 1x1 PNG header bytes
	const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const form = new FormData();
	form.append('name', 'Ann With Avatar');
	form.append('about', 'New avatar bio');
	form.append('avatar', new Blob([pngBytes], { type: 'image/png' }), 'avatar.png');

	const res = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	const body = await res.json();
	assert.equal(res.status, 200);
	assert.equal(body.user.name, 'Ann With Avatar');
	assert.equal(body.user.about, 'New avatar bio');
	assert.match(body.user.avatarUrl, /^\/uploads\/[a-f0-9-]+\.png$/);
	assert.equal('passwordHash' in body.user, false);
	trackUpload(body.user.avatarUrl);

	const [evAnn2, evBen1, evBen2] = await Promise.all([annTab2Event, benTab1Event, benTab2Event]);
	const expectedPayload = {
		_id: ann.user._id,
		name: 'Ann With Avatar',
		avatarUrl: body.user.avatarUrl,
		about: 'New avatar bio',
	};
	assert.deepEqual(evAnn2, expectedPayload);
	assert.deepEqual(evBen1, expectedPayload);
	assert.deepEqual(evBen2, expectedPayload);
	assert.equal('email' in evBen1, false);
	assert.equal('passwordHash' in evBen1, false);

	await new Promise((r) => setTimeout(r, 100));
	assert.equal(catReceived, false);

	// Avatar file is served with nosniff header
	const imgRes = await fetch(`${t.url}${body.user.avatarUrl}`);
	assert.equal(imgRes.status, 200);
	assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');

	// Partner chat list & chat endpoint reflect the new avatar and name
	const chatsRes = await t.api('GET', '/chats', { token: ben.token });
	assert.equal(chatsRes.body.chats[0].partner.avatarUrl, body.user.avatarUrl);
	assert.equal(chatsRes.body.chats[0].partner.name, 'Ann With Avatar');
	const chatRes = await t.api('GET', `/chats/${chatId}`, { token: ben.token });
	assert.equal(chatRes.body.chat.partner.avatarUrl, body.user.avatarUrl);
});

test('no-op PATCH /users/me does not emit duplicate profileUpdated events', async () => {
	const benSocket = await t.socketFor(ben.token);
	let count = 0;
	benSocket.on('profileUpdated', () => {
		count += 1;
	});

	const current = (await t.api('GET', '/auth/me', { token: ann.token })).body.user;
	const res = await t.api('PATCH', '/users/me', {
		token: ann.token,
		body: { name: current.name, about: current.about },
	});
	assert.equal(res.status, 200);
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(count, 0);
});

test('invalid avatar types and oversized files are rejected without leaving uploaded files behind', async () => {
	const beforeFiles = new Set(await fs.readdir(UPLOAD_DIR));

	// Reject SVG (browser-executable)
	const svgForm = new FormData();
	svgForm.append('avatar', new Blob(['<svg onload="alert(1)"></svg>'], { type: 'image/svg+xml' }), 'evil.svg');
	const svgRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: svgForm,
	});
	assert.equal(svgRes.status, 400);

	// Reject HTML / non-image
	const htmlForm = new FormData();
	htmlForm.append('avatar', new Blob(['<h1>hi</h1>'], { type: 'text/html' }), 'page.html');
	const htmlRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: htmlForm,
	});
	assert.equal(htmlRes.status, 400);

	// Reject non-image document
	const pdfForm = new FormData();
	pdfForm.append('avatar', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'doc.pdf');
	const pdfRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: pdfForm,
	});
	assert.equal(pdfRes.status, 400);

	// Reject file > 5 MB
	const bigForm = new FormData();
	bigForm.append('avatar', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'big.png');
	const bigRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: bigForm,
	});
	assert.equal(bigRes.status, 400);

	// Reject valid file when name validation fails and clean up temp upload
	const badNameForm = new FormData();
	badNameForm.append('name', '   ');
	badNameForm.append('avatar', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'ok.png');
	const badNameRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: badNameForm,
	});
	assert.equal(badNameRes.status, 400);

	const afterFiles = new Set(await fs.readdir(UPLOAD_DIR));
	assert.deepEqual(afterFiles, beforeFiles);
});

test('removing avatar clears avatarUrl and deletes previous local file', async () => {
	const current = (await t.api('GET', '/auth/me', { token: ann.token })).body.user;
	const oldFilename = path.basename(current.avatarUrl);
	const benSocket = await t.socketFor(ben.token);
	const evPromise = t.waitFor(benSocket, 'profileUpdated');

	const res = await t.api('PATCH', '/users/me', {
		token: ann.token,
		body: { removeAvatar: true },
	});
	assert.equal(res.status, 200);
	assert.equal(res.body.user.avatarUrl, '');

	const ev = await evPromise;
	assert.equal(ev.avatarUrl, '');

	const files = await fs.readdir(UPLOAD_DIR);
	assert.equal(files.includes(oldFilename), false);
});
