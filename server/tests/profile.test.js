const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob;

before(async () => {
	t = await startTestServer();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
});
after(() => t.stop());

test('PATCH /users/me is private and validates input', async () => {
	assert.equal((await t.api('PATCH', '/users/me', { body: { name: 'x' } })).status, 401);
	const form = new FormData();
	form.append('name', '  ');
	const res = await fetch(`${t.url}/api/users/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 400);
});

test('profile changes (name, about, avatar) reach chat partners live', async () => {
	const { body: opened } = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(opened.success, true);
	const bobSocket = await t.socketFor(bob.token);
	const updated = t.waitFor(bobSocket, 'profileUpdated');

	const form = new FormData();
	form.append('name', 'Anna Updated');
	form.append('about', 'Hello world');
	form.append('avatar', new Blob(['fake-image-bytes'], { type: 'image/png' }), 'me.png');
	const res = await fetch(`${t.url}/api/users/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.equal(body.user.name, 'Anna Updated');
	assert.equal(body.user.about, 'Hello world');
	assert.match(body.user.avatarUrl, /^\/uploads\//);

	const pushed = await updated;
	assert.equal(pushed.name, 'Anna Updated');
	assert.equal(pushed.avatarUrl, body.user.avatarUrl);

	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chats[0].partner.name, 'Anna Updated');
	assert.equal(chats[0].partner.avatarUrl, body.user.avatarUrl);
});

test('avatar upload refuses unsafe file types', async () => {
	const form = new FormData();
	form.append('name', 'Anna');
	form.append('avatar', new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }), 'evil.svg');
	const res = await fetch(`${t.url}/api/users/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 400);
});
