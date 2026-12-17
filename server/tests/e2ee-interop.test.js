const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const mine = require('./e2ee-client'); // the protocol as written for these tests (Node)

// The browser app's crypto (client/src/crypto/e2ee.ts) is compiled here and run against the test double above: what one
// encrypts, wraps or backs up, the other must open. If they drift apart, real people could not read each other's messages.
let app;
before(async () => {
	const { outputFiles } = await build({ entryPoints: [path.join(__dirname, '../../client/src/crypto/e2ee.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node20' });
	const module = { exports: {} };
	new Function('module', 'exports', 'require', outputFiles[0].text)(module, module.exports, require);
	app = module.exports;
});

const chatId = '65f000000000000000000010';
const [ann, bob] = ['65f000000000000000000001', '65f000000000000000000002'];

test('the app and the test double wrap chat keys for each other, both ways', async () => {
	const [a, b] = [await app.generateIdentity(), await mine.generateIdentity()];
	const key = await app.generateChatKey();
	// the app wraps for the double, the double opens it
	const wrapped = await app.wrapChatKey(a, ann, bob, b.publicKey, chatId, 3, key);
	const opened = await mine.unwrap(b.privateKey, a.publicKey, mine.wrapInfo(chatId, 3, ann, bob), wrapped);
	// the double wraps for the app, the app opens it
	const back = await mine.wrap(b.privateKey, a.publicKey, mine.wrapInfo(chatId, 4, bob, ann), key);
	const reopened = await app.unwrapChatKey(a, ann, bob, b.publicKey, chatId, 4, back);
	assert.deepEqual(Buffer.from(await crypto.subtle.exportKey('raw', opened)), Buffer.from(await crypto.subtle.exportKey('raw', key)));
	assert.deepEqual(Buffer.from(await crypto.subtle.exportKey('raw', reopened)), Buffer.from(await crypto.subtle.exportKey('raw', key)));
});

test('messages encrypted by the app open in the double, and the other way round, with the same context', async () => {
	const key = await app.generateChatKey();
	const fromApp = await app.encryptText(key, 2, chatId, 'm1', ann, 'héllo 👋 from the app');
	assert.equal(await mine.decryptText(key, fromApp, chatId, 'm1', ann), 'héllo 👋 from the app');
	const fromDouble = await mine.encryptText(key, 2, chatId, 'm2', bob, 'and back');
	assert.equal(await app.decryptText(key, fromDouble, chatId, 'm2', bob), 'and back');
	await assert.rejects(app.decryptText(key, fromApp, chatId, 'm2', ann)); // another message id
	await assert.rejects(app.decryptText(key, fromApp, chatId, 'm1', bob)); // another sender
});

test('a backup made by the app restores in the double, and the other way round', async () => {
	const id = await app.generateIdentity();
	const backup = await app.makeBackup(id, ann, 'a long passphrase here');
	assert.equal(backup.iterations, app.PBKDF2_ITERATIONS);
	const restored = await mine.restoreBackup(backup, ann, 'a long passphrase here', id.publicKey);
	assert.equal(Buffer.from(await crypto.subtle.exportKey('pkcs8', restored.privateKey)).toString('hex'), Buffer.from(await crypto.subtle.exportKey('pkcs8', id.privateKey)).toString('hex'));

	const other = await mine.generateIdentity();
	const theirs = await mine.makeBackup(other, bob, 'another passphrase');
	const opened = await app.restoreBackup(theirs, bob, 'another passphrase', other.publicKey);
	assert.equal(opened.publicKey, other.publicKey);
	await assert.rejects(app.restoreBackup(backup, ann, 'wrong passphrase', id.publicKey));
});

test('security codes are stable, readable and different for different keys', async () => {
	const [a, b] = [await app.generateIdentity(), await app.generateIdentity()];
	const code = await app.fingerprint(a.publicKey);
	assert.equal(code, await app.fingerprint(a.publicKey));
	assert.notEqual(code, await app.fingerprint(b.publicKey));
	assert.match(code, /^([0-9a-f]{5} ){5}[0-9a-f]{5}$/);
});
