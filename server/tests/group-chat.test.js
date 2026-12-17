const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, dan, groupId;
const sockets = {};

// Collects every `event` a socket receives, to check what did (and did not) arrive
const collect = (socket, event) => {
	const got = [];
	socket.on(event, (data) => got.push(data));
	return got;
};
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
// `who` types `text` into the group (their app encrypts it); `plain` is what a member's app shows for a message
const send = (who, chatId, text) => who.client.send(who.sock, chatId, text);
// what a hostile client sends: a well-formed envelope for a chat it has no keys for
const forged = (who, chatId) => new Promise((r) => who.sock.emit('newMessage', { chatId, enc: { epoch: 1, iv: Buffer.alloc(12).toString('base64'), ct: Buffer.alloc(40).toString('base64') } }, r));
const plain = (who, message, chatId = groupId) => who.client.read(chatId, message);
const listOf = async (who) => (await t.api('GET', '/chats', { token: who.token })).body.chats;
const messagesOf = async (who, chatId = groupId) => (await t.api('GET', `/messages/${chatId}`, { token: who.token })).body.messages;
const member = (who, path, method, body) => t.api(method, `/chats/${groupId}/members${path}`, { token: who.token, body });

before(async () => {
	t = await startTestServer();
	[ann, bob, cat, dan] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat'), await t.register('Dan')];
	for (const [name, who] of Object.entries({ ann, bob, cat, dan })) sockets[name] = who.sock = await t.socketFor(who.token);
});
after(() => t.stop());

test('creating a group needs a name, valid people, and makes the creator its admin', async () => {
	const create = (body) => t.api('POST', '/chats/groups', { token: ann.token, body });
	assert.equal((await create({ name: '  ', userIds: [bob.user._id] })).status, 400);
	assert.equal((await create({ name: 'x'.repeat(61), userIds: [bob.user._id] })).status, 400);
	assert.equal((await create({ name: 'Team', userIds: [] })).status, 400);
	assert.equal((await create({ name: 'Team', userIds: [ann.user._id] })).status, 400); // only yourself
	assert.equal((await create({ name: 'Team', userIds: ['nope'] })).status, 400);
	assert.equal((await create({ name: 'Team', userIds: ['65f0000000000000000000ff'] })).status, 404);
	const tooMany = Array.from({ length: 50 }, (_, i) => `65f${String(i).padStart(21, '0')}`);
	assert.equal((await create({ name: 'Team', userIds: tooMany })).status, 400);
	assert.equal((await t.api('POST', '/chats/groups', { body: { name: 'Team', userIds: [bob.user._id] } })).status, 401);

	const bobGot = t.waitFor(sockets.bob, 'newMessageReceived');
	const bobUpdated = t.waitFor(sockets.bob, 'chatUpdated');
	const { status, body } = await create({ name: ' Team ', userIds: [bob.user._id, cat.user._id, bob.user._id] });
	assert.equal(status, 201);
	groupId = body.chat._id;
	assert.equal(body.chat.isGroup, true);
	assert.equal(body.chat.name, 'Team');
	assert.equal(body.chat.members.length, 3); // duplicates ignored
	assert.deepEqual(body.chat.admins, [ann.user._id]);

	// the new members learn about it live, with a system message
	assert.equal((await bobUpdated).name, 'Team');
	const notice = await bobGot;
	assert.equal(notice.type, 'system');
	assert.match(notice.content, /Ann created the group "Team"/);
});

test('the group is in each member\'s chat list; the system message is not "unread"', async () => {
	for (const who of [ann, bob, cat]) {
		const group = (await listOf(who)).find((c) => c._id === groupId);
		assert.ok(group, 'group listed');
		assert.equal(group.name, 'Team');
		assert.equal(group.unreadCount, 0);
		assert.equal(group.lastMessage.type, 'system');
	}
	assert.equal((await listOf(dan)).length, 0);
});

test('outsiders cannot see a group, its messages or send to it', async () => {
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: dan.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${groupId}`, { token: dan.token })).status, 404);
	assert.equal((await t.api('PUT', `/messages/read/${groupId}`, { token: dan.token })).status, 404);
	assert.equal((await forged(dan, groupId)).ok, false);
});

test('group routes are refused on a one-to-one chat', async () => {
	const { body } = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	const res = await t.api('PATCH', `/chats/${body.chat._id}`, { token: ann.token, body: { name: 'Nope' } });
	assert.equal(res.status, 400);
	assert.equal((await t.api('POST', `/chats/${body.chat._id}/members`, { token: ann.token, body: { userIds: [cat.user._id] } })).status, 400);
});

test('a message goes to every other member, and to nobody else', async () => {
	const danGot = collect(sockets.dan, 'newMessageReceived');
	const [bobGot, catGot, annSent] = [t.waitFor(sockets.bob, 'newMessageReceived'), t.waitFor(sockets.cat, 'newMessageReceived'), t.waitFor(sockets.ann, 'messageSent')];
	const ack = await send(ann, groupId, 'hello team');
	assert.equal(ack.ok, true);
	const [b, c, a] = await Promise.all([bobGot, catGot, annSent]);
	assert.equal(await plain(bob, b), 'hello team');
	assert.equal(await plain(cat, c), 'hello team');
	assert.equal(c._id, b._id);
	assert.equal(a._id, b._id);
	assert.equal(b.sender, ann.user._id);
	await settle();
	assert.equal(danGot.length, 0);
});

test('unread counts are per member', async () => {
	const unread = async (who) => (await listOf(who)).find((c) => c._id === groupId).unreadCount;
	assert.equal(await unread(bob), 1);
	assert.equal(await unread(cat), 1);
	assert.equal(await unread(ann), 0);
	await t.api('PUT', `/messages/read/${groupId}`, { token: bob.token });
	assert.equal(await unread(bob), 0);
	assert.equal(await unread(cat), 1); // Cat has not read it yet
	await t.api('PUT', `/messages/read/${groupId}`, { token: cat.token });
	assert.equal(await unread(cat), 0);
});

test('ticks: delivered when everyone has it, read only when everyone has read it', async () => {
	const annStatus = collect(sockets.ann, 'messages_status');
	const bobGot = t.waitFor(sockets.bob, 'newMessageReceived');
	const catGot = t.waitFor(sockets.cat, 'newMessageReceived');
	await send(ann, groupId, 'second one');
	const { _id: id } = await bobGot;
	await catGot;
	const statusOf = async () => (await messagesOf(ann)).find((m) => m._id === id).status;

	sockets.bob.emit('message_delivered', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal(await statusOf(), 'sent'); // Cat has not got it yet
	assert.equal(annStatus.length, 0);

	sockets.cat.emit('message_delivered', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal(await statusOf(), 'delivered');
	assert.deepEqual(annStatus.pop(), { chatId: groupId, messageIds: [id], status: 'delivered' });

	sockets.bob.emit('messages_read', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal(await statusOf(), 'delivered'); // Cat has not read it yet
	assert.equal(annStatus.length, 0);

	sockets.cat.emit('messages_read', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal(await statusOf(), 'read');
	assert.deepEqual(annStatus.pop(), { chatId: groupId, messageIds: [id], status: 'read' });

	// late or repeated ticks never move it backwards
	sockets.bob.emit('message_delivered', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal(await statusOf(), 'read');
});

test('typing is shown to every other member', async () => {
	const [bobTyping, catTyping] = [t.waitFor(sockets.bob, 'typing'), t.waitFor(sockets.cat, 'typing')];
	const annTyping = collect(sockets.ann, 'typing');
	sockets.ann.emit('typing', { chatId: groupId });
	assert.deepEqual(await bobTyping, { chatId: groupId, senderId: ann.user._id });
	assert.deepEqual(await catTyping, { chatId: groupId, senderId: ann.user._id });
	await settle();
	assert.equal(annTyping.length, 0);
});

test('only admins can rename, add, remove or promote; outsiders get "not found"', async () => {
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: bob.token, body: { name: 'Mine now' } })).status, 403);
	assert.equal((await member(bob, '', 'POST', { userIds: [dan.user._id] })).status, 403);
	assert.equal((await member(bob, `/${cat.user._id}`, 'DELETE')).status, 403);
	assert.equal((await member(bob, `/${cat.user._id}`, 'PATCH', { admin: true })).status, 403);
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: dan.token, body: { name: 'x' } })).status, 404);
	assert.equal((await member(dan, '', 'POST', { userIds: [dan.user._id] })).status, 404);
	assert.equal((await member(dan, `/${dan.user._id}`, 'DELETE')).status, 404);
});

test('an admin renames the group and everyone sees the notice', async () => {
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: ann.token, body: { name: '' } })).status, 400);
	const [updated, notice] = [t.waitFor(sockets.cat, 'chatUpdated'), t.waitFor(sockets.cat, 'newMessageReceived')];
	const res = await t.api('PATCH', `/chats/${groupId}`, { token: ann.token, body: { name: 'Team Rocket' } });
	assert.equal(res.body.chat.name, 'Team Rocket');
	assert.equal((await updated).name, 'Team Rocket');
	assert.match((await notice).content, /changed the group name to "Team Rocket"/);
});

test('adding a member: they join live, and see only what is sent after they joined', async () => {
	assert.equal((await member(ann, '', 'POST', { userIds: [bob.user._id] })).status, 400); // already in
	assert.equal((await member(ann, '', 'POST', { userIds: [] })).status, 400);
	assert.equal((await member(ann, '', 'POST', { userIds: ['65f0000000000000000000ff'] })).status, 404);

	const danUpdated = t.waitFor(sockets.dan, 'chatUpdated');
	const res = await member(ann, '', 'POST', { userIds: [dan.user._id] });
	assert.equal(res.status, 200);
	assert.equal(res.body.chat.members.length, 4);
	assert.equal((await danUpdated).members.length, 4);

	const danGot = t.waitFor(sockets.dan, 'newMessageReceived');
	await send(bob, groupId, 'welcome Dan');
	assert.equal(await plain(dan, await danGot), 'welcome Dan');

	const seen = await Promise.all((await messagesOf(dan)).map((m) => plain(dan, m)));
	assert.ok(seen.includes('welcome Dan'));
	assert.ok(seen.some((c) => /Ann added Dan/.test(c)));
	assert.ok(!seen.includes('hello team'), 'no history from before Dan joined');
	assert.ok(!seen.includes('second one'));
	// older messages are not "unread" for Dan, and keep their ticks (Dan does not hold them back)
	assert.equal((await listOf(dan)).find((c) => c._id === groupId).unreadCount, 1);
	const old = await Promise.all((await messagesOf(ann)).map(async (m) => ({ m, text: await plain(ann, m) })));
	assert.equal(old.find((x) => x.text === 'hello team').m.status, 'read');
});

test('promoting and demoting admins', async () => {
	assert.equal((await member(ann, `/${bob.user._id}`, 'PATCH', { admin: 'yes' })).status, 400);
	assert.equal((await member(ann, `/${ann.user._id}`, 'PATCH', { admin: false })).status, 400); // the only admin
	assert.equal((await member(ann, '/65f0000000000000000000ff', 'PATCH', { admin: true })).status, 404);

	const res = await member(ann, `/${bob.user._id}`, 'PATCH', { admin: true });
	assert.deepEqual(res.body.chat.admins.sort(), [ann.user._id, bob.user._id].sort());
	// Bob can now do admin things
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: bob.token, body: { name: 'Team Rocket' } })).status, 200);
	assert.equal((await member(ann, `/${bob.user._id}`, 'PATCH', { admin: false })).body.chat.admins.length, 1);
});

test('removing a member: they are told, lose access, and stop holding back the ticks', async () => {
	const catRemoved = t.waitFor(sockets.cat, 'removedFromChat');
	const catGot = collect(sockets.cat, 'newMessageReceived');
	const [bobGot, annStatus] = [t.waitFor(sockets.bob, 'newMessageReceived'), collect(sockets.ann, 'messages_status')];
	await send(ann, groupId, 'before Cat goes');
	const { _id: id } = await bobGot;
	await settle();
	for (const who of ['bob', 'dan']) sockets[who].emit('messages_read', { chatId: groupId, messageIds: [id] });
	await settle();
	assert.equal((await messagesOf(ann)).find((m) => m._id === id).status, 'sent'); // Cat's app never confirmed it
	catGot.length = 0;

	const res = await member(ann, `/${cat.user._id}`, 'DELETE');
	assert.equal(res.status, 200);
	assert.equal(res.body.chat.members.length, 3);
	assert.deepEqual(await catRemoved, { chatId: groupId });
	await settle();
	assert.equal((await messagesOf(ann)).find((m) => m._id === id).status, 'read'); // nobody left to wait for
	assert.ok(annStatus.some((e) => e.status === 'read' && e.messageIds.includes(id)));

	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${groupId}`, { token: cat.token })).status, 404);
	assert.equal((await forged(cat, groupId)).ok, false);
	assert.equal((await listOf(cat)).some((c) => c._id === groupId), false);
	await send(ann, groupId, 'Cat cannot see this');
	await settle();
	assert.equal(catGot.length, 0);
	assert.equal((await member(ann, `/${cat.user._id}`, 'DELETE')).status, 404); // not in the group any more
});

test('anyone can leave; when the last admin leaves, another member becomes admin', async () => {
	const bobLeft = await member(bob, `/${bob.user._id}`, 'DELETE');
	assert.equal(bobLeft.status, 200);
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: bob.token })).status, 404);
	assert.ok((await messagesOf(ann)).some((m) => m.type === 'system' && /Bob left/.test(m.content)));

	const danUpdated = t.waitFor(sockets.dan, 'chatUpdated');
	assert.equal((await member(ann, `/${ann.user._id}`, 'DELETE')).status, 200);
	const after = await danUpdated;
	assert.deepEqual(after.admins, [dan.user._id]); // Dan is the only one left, so Dan is the admin
	assert.equal(after.members.length, 1);
});

test('when the last person leaves, the group is gone', async () => {
	assert.equal((await member(dan, `/${dan.user._id}`, 'DELETE')).body.chat, null);
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: dan.token })).status, 404);
});
