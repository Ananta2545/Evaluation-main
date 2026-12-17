const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const { TestClient, generateIdentity, makeBackup, restoreBackup, encryptText, decryptText, makeId } = require('./e2ee-client');

let t, ann, bob, cat, dan, eve, noKeys, groupId, directId;
const S = {};
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const api = (who, method, path, body) => t.api(method, path, { token: who.token, body });
const messagesOf = async (who, chatId) => (await api(who, 'GET', `/messages/${chatId}`)).body.messages;
const send = (who, chatId, text) => who.client.send(who.sock, chatId, text);
const envelope = (bytes = 40, epoch = 1) => ({ epoch, iv: Buffer.alloc(12).toString('base64'), ct: Buffer.alloc(bytes).toString('base64') });
const emit = (who, payload) => new Promise((r) => who.sock.emit('newMessage', payload, r));
// everything the database holds, as text: to look for anything readable
const dump = async () => JSON.stringify(await Promise.all(['messages', 'chats', 'users'].map((c) => mongoose.connection.db.collection(c).find().toArray())));

before(async () => {
	t = await startTestServer();
	[ann, bob, cat, dan, eve] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat'), await t.register('Dan'), await t.register('Eve')];
	noKeys = await t.register('Newbie', { keys: false });
	for (const who of [ann, bob, cat, dan, eve]) who.sock = await t.socketFor(who.token);
	directId = (await api(ann, 'POST', '/chats', { userId: bob.user._id })).body.chat._id;
	groupId = (await api(ann, 'POST', '/chats/groups', { name: 'Secrets', userIds: [bob.user._id, cat.user._id] })).body.chat._id;
});
after(() => t.stop());

test('the database never holds a message text, in any chat', async () => {
	const needle = 'the-eagle-lands-at-midnight';
	const got = t.waitFor(bob.sock, 'newMessageReceived');
	assert.equal((await send(ann, directId, needle)).ok, true);
	await send(bob, groupId, `${needle} (group)`);
	const message = await got;
	assert.equal(message.content, '');
	assert.equal(await bob.client.read(directId, message), needle);

	const everything = await dump();
	assert.ok(!everything.includes('eagle'), 'plaintext found in the database');
	assert.ok(!everything.includes(Buffer.from(needle).toString('base64')), 'base64 of the plaintext found in the database');
	// the chat list's preview is ciphertext as well
	const list = (await api(bob, 'GET', '/chats')).body.chats;
	assert.ok(list.every((c) => !JSON.stringify(c.lastMessage).includes('eagle')));
	assert.equal(await bob.client.read(directId, list.find((c) => c._id === directId).lastMessage), needle);
});

test('the server cannot read what it stores: only the members can', async () => {
	const [message] = (await messagesOf(ann, directId)).slice(-1);
	assert.equal(await ann.client.read(directId, message), 'the-eagle-lands-at-midnight');
	// Cat is not in the direct chat: no keys for her, and nothing she can ask the server for would help
	assert.equal((await api(cat, 'GET', `/chats/${directId}/keys`)).status, 404);
	assert.equal((await api(cat, 'GET', `/messages/${directId}`)).status, 404);
	// A member with a different key cannot open it either
	const stranger = new TestClient({ api: t.api, user: cat.user, token: cat.token, identity: await generateIdentity() });
	await assert.rejects(stranger.read(directId, message));
});

test('a ciphertext cannot be moved to another message, chat or sender', async () => {
	const [message] = (await messagesOf(ann, directId)).slice(-1);
	const key = await ann.client.keyFor(directId, message.enc.epoch);
	const open = (chatId, id, sender) => decryptText(key, message.enc, chatId, id, sender);
	assert.equal(await open(directId, message._id, ann.user._id), 'the-eagle-lands-at-midnight');
	await assert.rejects(open(directId, makeId(), ann.user._id)); // another message
	await assert.rejects(open(groupId, message._id, ann.user._id)); // another chat
	await assert.rejects(open(directId, message._id, bob.user._id)); // another sender
	await assert.rejects(decryptText(key, { ...message.enc, epoch: message.enc.epoch + 1 }, directId, message._id, ann.user._id)); // another epoch
});

test('plaintext, a stale key and a missing key are refused with a reason', async () => {
	assert.equal((await emit(ann, { chatId: directId, message: 'hi' })).code, 'PLAINTEXT');
	assert.equal((await emit(ann, { chatId: directId, message: 'hi', enc: envelope() })).code, 'PLAINTEXT');
	assert.equal((await emit(ann, { chatId: directId, enc: envelope(40, 7) })).code, 'KEY_EPOCH_MISMATCH');
	assert.equal((await emit(ann, { chatId: directId, enc: envelope(40, 0) })).ok, false);
	// a chat that has no key yet: nothing can be sent into it
	const fresh = (await api(ann, 'POST', '/chats', { userId: cat.user._id })).body.chat;
	assert.equal(fresh.keyEpoch, 0);
	assert.equal((await emit(ann, { chatId: fresh._id, enc: envelope() })).code, 'KEY_EPOCH_MISMATCH');
});

test('public keys: checked, published once, and replaced only by an explicit reset', async () => {
	const key = (await generateIdentity()).publicKey;
	assert.equal((await api(noKeys, 'PUT', '/keys/me', { publicKey: 'nope' })).status, 400);
	assert.equal((await api(noKeys, 'PUT', '/keys/me', { publicKey: Buffer.alloc(90).toString('base64') })).status, 400);
	assert.equal((await api(noKeys, 'PUT', '/keys/me', { publicKey: key, backup: { v: 1, salt: 'x' } })).status, 400);
	assert.equal((await api(noKeys, 'PUT', '/keys/me', { publicKey: key })).status, 200);
	assert.equal((await api(noKeys, 'PUT', '/keys/me', { publicKey: (await generateIdentity()).publicKey })).status, 409); // no silent replacement
	assert.equal((await api(noKeys, 'GET', '/keys/me')).body.publicKey, key);
	assert.equal((await t.api('PUT', '/keys/me', { body: { publicKey: key } })).status, 401);

	const { body } = await api(ann, 'GET', `/keys?ids=${ann.user._id},${bob.user._id},${noKeys.user._id}`);
	assert.equal(body.keys.length, 3);
	assert.equal((await api(ann, 'GET', '/keys?ids=nope')).status, 400);
});

test('nobody can start a chat with, or add, someone who has no encryption key yet', async () => {
	const nobody = await t.register('Nokey2', { keys: false });
	assert.equal((await api(ann, 'POST', '/chats', { userId: nobody.user._id })).status, 409);
	assert.equal((await api(ann, 'POST', '/chats/groups', { name: 'x', userIds: [nobody.user._id] })).status, 409);
	assert.equal((await api(nobody, 'POST', '/chats', { userId: ann.user._id })).status, 409); // nor can they, until they have one
	const res = await api(ann, 'POST', `/chats/${groupId}/members`, { userIds: [nobody.user._id] });
	assert.equal(res.status, 409);
	assert.match(res.body.message, /Nokey2 hasn't set up encryption/);
});

test('chat keys: wrapped for every member; the server checks who, never what', async () => {
	const chat = (await api(ann, 'POST', '/chats', { userId: dan.user._id })).body.chat._id;
	const st = (await api(ann, 'GET', `/chats/${chat}/keys`)).body;
	const wrapped = (user) => ({ user, iv: Buffer.alloc(12).toString('base64'), wrapped: Buffer.alloc(48).toString('base64') });
	const post = (who, body) => api(who, 'POST', `/chats/${chat}/keys`, body);
	assert.equal(st.keyEpoch, 0);
	assert.equal((await post(cat, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(dan.user._id)] })).status, 404); // not a member
	assert.equal((await post(ann, { epoch: 1, keys: [wrapped(ann.user._id)] })).status, 400); // Dan is missing
	assert.equal((await post(ann, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(cat.user._id)] })).status, 400); // Cat is not a member
	assert.equal((await post(ann, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(ann.user._id)] })).status, 400); // twice
	assert.equal((await post(ann, { epoch: 1, keys: [{ ...wrapped(ann.user._id), wrapped: 'AAAA' }, wrapped(dan.user._id)] })).status, 400); // wrong size
	assert.equal((await post(ann, { epoch: 3, keys: [wrapped(ann.user._id), wrapped(dan.user._id)] })).status, 409); // skipping an epoch
	assert.equal((await post(ann, { epoch: 'one', keys: [] })).status, 400);

	// two members making the first key at the same moment: exactly one wins, the other is told to use theirs
	const results = await Promise.all([post(ann, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(dan.user._id)] }), post(dan, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(dan.user._id)] })]);
	assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
	const winner = results[0].status === 200 ? ann : dan;
	assert.equal((await api(ann, 'GET', `/chats/${chat}/keys`)).body.keyEpoch, 1);
	assert.equal((await post(winner, { epoch: 1, keys: [wrapped(ann.user._id), wrapped(dan.user._id)] })).status, 200); // sharing again changes nothing...
	assert.equal((await api(ann, 'GET', `/chats/${chat}/keys`)).body.mine.length, 1); // ...and never adds a second copy
});

test('adding a member makes a new key; the newcomer cannot read what came before', async () => {
	const before = (await send(ann, groupId, 'before Dan')).ok;
	assert.equal(before, true);
	const oldEpoch = (await api(ann, 'GET', `/chats/${groupId}/keys`)).body.keyEpoch;

	const res = await api(ann, 'POST', `/chats/${groupId}/members`, { userIds: [dan.user._id] });
	assert.equal(res.body.chat.needsRotation, true);
	// until somebody makes the new key, nobody can send, not even with the old one
	assert.equal((await emit(ann, { chatId: groupId, enc: envelope(40, oldEpoch) })).code, 'KEY_ROTATION_REQUIRED');
	assert.equal((await send(ann, groupId, 'sneaky')).ok, true); // the app makes the new key itself, then sends

	const st = (await api(dan, 'GET', `/chats/${groupId}/keys`)).body;
	assert.equal(st.keyEpoch, oldEpoch + 1);
	assert.equal(st.needsRotation, false);
	assert.deepEqual(st.mine.map((k) => k.epoch), [oldEpoch + 1]); // only the new key
	const history = await messagesOf(dan, groupId);
	assert.ok(history.every((m) => m.type === 'system' || m.enc.epoch > oldEpoch)); // and the server does not even show Dan the old messages
	assert.equal(await dan.client.read(groupId, history.find((m) => m.type === 'text')), 'sneaky');
});

test('a message is refused while the chat key needs renewing, and the renewal is shown to everyone', async () => {
	const updated = t.waitFor(bob.sock, 'chatUpdated');
	await api(ann, 'POST', `/chats/${groupId}/members`, { userIds: [eve.user._id] });
	assert.equal((await updated).needsRotation, true);
	const epoch = (await api(bob, 'GET', `/chats/${groupId}/keys`)).body.keyEpoch;
	const ack = await emit(bob, { chatId: groupId, enc: envelope(40, epoch) });
	assert.equal(ack.code, 'KEY_ROTATION_REQUIRED');

	const changed = t.waitFor(cat.sock, 'chatKeysChanged');
	assert.equal((await send(bob, groupId, 'after Eve joined')).ok, true);
	assert.deepEqual(await changed, { chatId: groupId });
	assert.equal((await api(cat, 'GET', `/chats/${groupId}/keys`)).body.needsRotation, false);
});

test('removing a member makes a new key they never get; their old keys are deleted', async () => {
	await eve.client.sync(groupId); // Eve's app has the current key
	const epoch = (await api(ann, 'GET', `/chats/${groupId}/keys`)).body.keyEpoch;
	assert.equal((await api(ann, 'DELETE', `/chats/${groupId}/members/${eve.user._id}`)).status, 200);
	assert.equal((await api(eve, 'GET', `/chats/${groupId}/keys`)).status, 404);
	assert.equal((await api(eve, 'GET', `/messages/${groupId}`)).status, 404);
	assert.equal((await api(ann, 'GET', `/chats/${groupId}/keys`)).body.needsRotation, true);

	assert.equal((await send(ann, groupId, 'Eve is gone')).ok, true);
	const st = (await api(ann, 'GET', `/chats/${groupId}/keys`)).body;
	assert.equal(st.keyEpoch, epoch + 1);
	assert.ok(!st.members.some((m) => m.userId === eve.user._id));
	// Eve's stored wrapped keys are gone, and nothing was wrapped for her
	const chat = await mongoose.connection.db.collection('chats').findOne({ _id: new mongoose.Types.ObjectId(groupId) });
	assert.ok(!chat.keys.some((k) => String(k.user) === eve.user._id));
	// Eve still holds the key she had, but it opens nothing that was sent after she left
	const [last] = (await messagesOf(ann, groupId)).filter((m) => m.type === 'text').slice(-1);
	assert.equal(last.enc.epoch, epoch + 1);
	const eves = eve.client.keys.get(`${groupId}:${epoch}`);
	assert.ok(eves);
	await assert.rejects(decryptText(eves, last.enc, groupId, last._id, ann.user._id));
});

test('recovery: a new device restores the identity from the passphrase backup, and wrong passphrases fail', async () => {
	const person = await t.register('Fay', { keys: false });
	const identity = await generateIdentity();
	const phone = new TestClient({ api: t.api, user: person.user, token: person.token, identity });
	person.sock = await t.socketFor(person.token);
	const backup = await makeBackup(identity, person.user._id, 'correct horse battery staple');
	assert.equal((await api(person, 'PUT', '/keys/me', { publicKey: identity.publicKey, backup })).status, 200);
	person.client = phone;
	const chat = (await api(person, 'POST', '/chats', { userId: ann.user._id })).body.chat._id;
	await send(person, chat, 'hello from the old phone');
	const id = (await messagesOf(ann, chat)).at(-1);

	// a new device has nothing but the login: it fetches the encrypted backup
	const { body } = await api(person, 'GET', '/keys/me');
	assert.ok(!JSON.stringify(body).includes('correct horse'));
	await assert.rejects(restoreBackup(body.backup, person.user._id, 'wrong passphrase', body.publicKey));
	await assert.rejects(restoreBackup(body.backup, ann.user._id, 'correct horse battery staple', body.publicKey)); // bound to the account
	const restored = new TestClient({ api: t.api, user: person.user, token: person.token, identity: await restoreBackup(body.backup, person.user._id, 'correct horse battery staple', body.publicKey) });
	assert.equal(await restored.read(chat, id), 'hello from the old phone'); // the whole history opens, no one else involved

	// the backup can be replaced (a new passphrase)
	const newer = await makeBackup(identity, person.user._id, 'a brand new passphrase');
	assert.equal((await api(person, 'PUT', '/keys/me/backup', { backup: newer })).status, 200);
	assert.equal((await api(person, 'PUT', '/keys/me/backup', { backup: { ...newer, iterations: 10 } })).status, 400);
	assert.equal((await api(noKeys, 'PUT', '/keys/me/backup', { backup: newer })).status, 200); // has keys, so allowed
	const nobody = await t.register('Nokey3', { keys: false });
	assert.equal((await api(nobody, 'PUT', '/keys/me/backup', { backup: newer })).status, 409);
});

test('key loss: after a reset, the other members share the current key again; older keys are gone for good', async () => {
	const { body: before } = await api(cat, 'GET', `/chats/${groupId}/keys`);
	const oldMessage = (await messagesOf(cat, groupId)).filter((m) => m.type === 'text').find((m) => m.enc.epoch < before.keyEpoch);
	assert.ok(oldMessage, 'there is a message from an earlier epoch');
	assert.equal(await cat.client.read(groupId, oldMessage), 'the-eagle-lands-at-midnight (group)');

	const note = t.waitFor(bob.sock, 'chatKeysChanged');
	cat.client.identity = await generateIdentity(); // Cat lost her phone and her backup
	cat.client.keys.clear();
	assert.equal((await api(cat, 'PUT', '/keys/me', { publicKey: cat.client.identity.publicKey })).status, 409); // an explicit reset is needed
	assert.equal((await api(cat, 'PUT', '/keys/me', { publicKey: cat.client.identity.publicKey, reset: true })).status, 200);
	assert.ok((await note).chatId);

	// the server shows Cat is locked out of the current epoch, in every chat...
	const st = (await api(bob, 'GET', `/chats/${groupId}/keys`)).body;
	assert.deepEqual(st.missing, [cat.user._id]);
	assert.equal((await api(cat, 'GET', `/chats/${groupId}/keys`)).body.mine.length, 0);

	// keys Cat wrapped for others before the reset still open for them: they carry the public key she had then
	const bobsKeys = (await api(bob, 'GET', `/chats/${groupId}/keys`)).body.mine;
	const wrappedByCat = bobsKeys.find((k) => k.wrappedBy === cat.user._id);
	if (wrappedByCat) assert.notEqual(wrappedByCat.wrapperKey, cat.client.identity.publicKey);

	// ...until another member's app notices and shares it (what the app does on opening the chat)
	await bob.client.sync(groupId);
	assert.deepEqual((await api(bob, 'GET', `/chats/${groupId}/keys`)).body.missing, []);
	await send(bob, groupId, 'welcome back Cat');
	const latest = (await messagesOf(cat, groupId)).filter((m) => m.type === 'text').at(-1);
	assert.equal(await cat.client.read(groupId, latest), 'welcome back Cat');
	// what was sent under earlier keys stays closed to the new identity
	await assert.rejects(cat.client.read(groupId, oldMessage));
});

test('a reset cannot be used to take over someone else\'s chats: keys wrapped for the old key stay useless to the new one', async () => {
	// Mallory registers, then "resets" nothing she owns: she has no keys in Ann and Bob's chat and cannot fetch any
	const mallory = await t.register('Mallory');
	assert.equal((await api(mallory, 'GET', `/chats/${directId}/keys`)).status, 404);
	assert.equal((await api(mallory, 'POST', `/chats/${directId}/keys`, { epoch: 1, keys: [] })).status, 404);
	const stolen = new TestClient({ api: t.api, user: ann.user, token: mallory.token, identity: mallory.client.identity });
	await assert.rejects(stolen.read(directId, (await messagesOf(ann, directId)).at(-1))); // not even with a valid-looking client
});

test('after the person who made a chat key resets, the others can still open it on a fresh device', async () => {
	const gus = await t.register('Gus');
	gus.sock = await t.socketFor(gus.token);
	const chat = (await api(gus, 'POST', '/chats', { userId: ann.user._id })).body.chat._id;
	await send(gus, chat, 'written under the key Gus made'); // Gus wraps the key for Ann (and himself)
	const message = (await messagesOf(ann, chat)).at(-1);

	gus.client.identity = await generateIdentity(); // Gus loses everything and starts over
	assert.equal((await api(gus, 'PUT', '/keys/me', { publicKey: gus.client.identity.publicKey, reset: true })).status, 200);

	const freshAnn = new TestClient({ api: t.api, user: ann.user, token: ann.token, identity: ann.client.identity }); // nothing cached
	assert.equal(await freshAnn.read(chat, message), 'written under the key Gus made');
});
