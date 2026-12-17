const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, dan;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat, dan] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat'), await t.register('Dan')];
});
after(() => t.stop());

test('creating a group validates inputs and notifies all members', async () => {
	assert.equal((await t.api('POST', '/chats/group', { token: ann.token, body: { name: '  ', participantIds: [bob.user._id] } })).status, 400);
	assert.equal((await t.api('POST', '/chats/group', { token: ann.token, body: { name: 'Solo', participantIds: [ann.user._id] } })).status, 400);
	assert.equal((await t.api('POST', '/chats/group', { token: ann.token, body: { name: 'Ghost', participantIds: ['65f000000000000000000099'] } })).status, 404);

	const [b, c] = [await t.socketFor(bob.token), await t.socketFor(cat.token)];
	const bUpdated = t.waitFor(b, 'chatUpdated');
	const cUpdated = t.waitFor(c, 'chatUpdated');

	const res = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'Study Group', participantIds: [bob.user._id, cat.user._id] },
	});
	assert.equal(res.status, 201);
	const group = res.body.chat;
	assert.equal(group.isGroup, true);
	assert.equal(group.name, 'Study Group');
	assert.equal(group.participants.length, 3);
	assert.deepEqual(group.admins, [ann.user._id]);
	assert.equal(group.lastMessage.type, 'system');

	assert.equal((await bUpdated)._id, group._id);
	assert.equal((await cUpdated)._id, group._id);

	// System creation notice does not create a fake unread badge
	const bobChats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(bobChats.find((x) => x._id === group._id).unreadCount, 0);
});

test('group messages fan out, typing reaches all others, and read ticks wait for everyone', async () => {
	const groupRes = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'Trio', participantIds: [bob.user._id, cat.user._id] },
	});
	const groupId = groupRes.body.chat._id;
	const [a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];

	// Typing reaches both Bob and Cat
	const bTyping = t.waitFor(b, 'typing');
	const cTyping = t.waitFor(c, 'typing');
	a.emit('typing', { chatId: groupId });
	assert.deepEqual(await bTyping, { chatId: groupId, senderId: ann.user._id });
	assert.deepEqual(await cTyping, { chatId: groupId, senderId: ann.user._id });

	// New message reaches both Bob and Cat
	const msgId = '65f000000000000000000101';
	const bMsg = t.waitFor(b, 'newMessageReceived');
	const cMsg = t.waitFor(c, 'newMessageReceived');
	const ack = await new Promise((r) => a.emit('newMessage', { chatId: groupId, message: 'Hello team', _id: msgId }, r));
	assert.equal(ack.ok, true);
	assert.equal((await bMsg).content, 'Hello team');
	assert.equal((await cMsg).content, 'Hello team');

	// Bob delivers -> Ann sees 'delivered'
	const delivered = t.waitFor(a, 'messages_status');
	b.emit('message_delivered', { chatId: groupId, messageIds: [msgId] });
	assert.deepEqual(await delivered, { chatId: groupId, messageIds: [msgId], status: 'delivered' });

	// Bob reads -> status MUST NOT become 'read' yet because Cat has not read it
	b.emit('messages_read', { chatId: groupId, messageIds: [msgId] });
	await new Promise((r) => setTimeout(r, 120));
	let msgs = (await t.api('GET', `/messages/${groupId}`, { token: ann.token })).body.messages;
	assert.equal(msgs.find((m) => m._id === msgId).status, 'delivered');

	// Bob's unreadCount cleared, Cat's still 1
	const bobGroup = (await t.api('GET', '/chats', { token: bob.token })).body.chats.find((x) => x._id === groupId);
	const catGroup = (await t.api('GET', '/chats', { token: cat.token })).body.chats.find((x) => x._id === groupId);
	assert.equal(bobGroup.unreadCount, 0);
	assert.equal(catGroup.unreadCount, 1);

	// Cat reads -> NOW Ann sees 'read'
	const read = t.waitFor(a, 'messages_status');
	c.emit('messages_read', { chatId: groupId, messageIds: [msgId] });
	assert.deepEqual(await read, { chatId: groupId, messageIds: [msgId], status: 'read' });

	// Status never goes backwards
	b.emit('message_delivered', { chatId: groupId, messageIds: [msgId] });
	await new Promise((r) => setTimeout(r, 100));
	msgs = (await t.api('GET', `/messages/${groupId}`, { token: ann.token })).body.messages;
	assert.equal(msgs.find((m) => m._id === msgId).status, 'read');
});

test('removing the last unread member updates eligible receipts without another read', async () => {
	const group = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'Receipt changes', participantIds: [bob.user._id, cat.user._id] },
	});
	const chatId = group.body.chat._id;
	const sender = await t.socketFor(ann.token);
	const send = async (message) => {
		const ack = await new Promise((resolve) => sender.emit('newMessage', { chatId, message }, resolve));
		assert.equal(ack.ok, true);
	};
	await send('Bob reads this');
	const read = await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });
	assert.equal(read.body.updated, 1);
	await send('Bob has not read this');

	const statuses = async () => {
		const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
		return Object.fromEntries(body.messages.filter((message) => message.type !== 'system').map((message) => [message.content, message]));
	};
	const before = await statuses();
	assert.equal(before['Bob reads this'].status, 'delivered');
	const [update, removed] = await Promise.all([
		t.waitFor(sender, 'messages_status'),
		t.api('DELETE', `/chats/${chatId}/members/${cat.user._id}`, { token: ann.token }),
	]);
	assert.equal(removed.status, 200);

	const after = await statuses();
	assert.equal(after['Bob reads this'].status, 'read');
	assert.equal(after['Bob has not read this'].status, 'sent');
	assert.deepEqual(update, { chatId, messageIds: [before['Bob reads this']._id], status: 'read' });
});

test('admin controls, system messages, access checks, and admin succession on leave', async () => {
	const groupRes = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'Alpha', participantIds: [bob.user._id, cat.user._id] },
	});
	const groupId = groupRes.body.chat._id;
	const [b, d] = [await t.socketFor(bob.token), await t.socketFor(dan.token)];

	// Non-member (Dan) gets 404 everywhere; non-admin member (Bob) gets 403 on admin actions
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: dan.token })).status, 404);
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: dan.token, body: { name: 'Hack' } })).status, 404);
	assert.equal((await t.api('PATCH', `/chats/${groupId}`, { token: bob.token, body: { name: 'Nope' } })).status, 403);
	assert.equal((await t.api('POST', `/chats/${groupId}/members`, { token: bob.token, body: { userIds: [dan.user._id] } })).status, 403);
	assert.equal((await t.api('DELETE', `/chats/${groupId}/members/${cat.user._id}`, { token: bob.token })).status, 403);

	// Admin renames group -> system message
	const bSysRename = t.waitFor(b, 'newMessageReceived');
	const rename = await t.api('PATCH', `/chats/${groupId}`, { token: ann.token, body: { name: 'Beta' } });
	assert.equal(rename.status, 200);
	assert.equal(rename.body.chat.name, 'Beta');
	assert.match((await bSysRename).content, /renamed the group to "Beta"/);

	// Admin adds Dan -> Dan gets chatUpdated, system message says "Ann added Dan"
	const dAdded = t.waitFor(d, 'chatUpdated');
	const bSysAdd = t.waitFor(b, 'newMessageReceived');
	const add = await t.api('POST', `/chats/${groupId}/members`, { token: ann.token, body: { userIds: [dan.user._id] } });
	assert.equal(add.status, 200);
	assert.equal((await dAdded)._id, groupId);
	assert.match((await bSysAdd).content, /Ann added Dan/);

	// Admin removes Dan -> Dan receives chatRemoved and loses access immediately
	const dRemoved = t.waitFor(d, 'chatRemoved');
	const remove = await t.api('DELETE', `/chats/${groupId}/members/${dan.user._id}`, { token: ann.token });
	assert.equal(remove.status, 200);
	assert.deepEqual(await dRemoved, { chatId: groupId });
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: dan.token })).status, 404);
	const blocked = await new Promise((r) => d.emit('newMessage', { chatId: groupId, message: 'Still here?' }, r));
	assert.equal(blocked.ok, false);

	// Last admin (Ann) leaves -> Bob is auto-promoted to admin and can rename
	const leave = await t.api('DELETE', `/chats/${groupId}/members/${ann.user._id}`, { token: ann.token });
	assert.equal(leave.status, 200);
	assert.equal((await t.api('GET', `/chats/${groupId}`, { token: ann.token })).status, 404);
	const bobRename = await t.api('PATCH', `/chats/${groupId}`, { token: bob.token, body: { name: 'Gamma' } });
	assert.equal(bobRename.status, 200);
	assert.equal(bobRename.body.chat.name, 'Gamma');
});

test('promote/demote admins and protect group creator from removal or demotion', async () => {
	const groupRes = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'Admins', participantIds: [bob.user._id, cat.user._id] },
	});
	const groupId = groupRes.body.chat._id;
	assert.equal(groupRes.body.chat.createdBy, ann.user._id);

	// Non-admin (Bob) cannot promote anyone; creator (Ann) cannot demote herself
	assert.equal((await t.api('PATCH', `/chats/${groupId}/admins/${cat.user._id}`, { token: bob.token, body: { admin: true } })).status, 403);
	assert.equal((await t.api('PATCH', `/chats/${groupId}/admins/${ann.user._id}`, { token: ann.token, body: { admin: false } })).status, 403);

	// Ann promotes Bob -> system message + chatUpdated, Bob now has admin rights
	const b = await t.socketFor(bob.token);
	const bUpdated = t.waitFor(b, 'chatUpdated');
	const bSys = t.waitFor(b, 'newMessageReceived');
	const promote = await t.api('PATCH', `/chats/${groupId}/admins/${bob.user._id}`, { token: ann.token, body: { admin: true } });
	assert.equal(promote.status, 200);
	assert.equal(promote.body.chat.admins.includes(bob.user._id), true);
	assert.equal((await bUpdated).admins.includes(bob.user._id), true);
	assert.match((await bSys).content, /Ann made Bob an admin/);

	// Even with other admins, neither Bob nor creator Ann can demote Ann, nor can Bob demote himself
	assert.equal((await t.api('PATCH', `/chats/${groupId}/admins/${ann.user._id}`, { token: bob.token, body: { admin: false } })).status, 403);
	assert.equal((await t.api('PATCH', `/chats/${groupId}/admins/${ann.user._id}`, { token: ann.token, body: { admin: false } })).status, 403);
	assert.equal((await t.api('PATCH', `/chats/${groupId}/admins/${bob.user._id}`, { token: bob.token, body: { admin: false } })).status, 400);
	assert.equal((await t.api('DELETE', `/chats/${groupId}/members/${ann.user._id}`, { token: bob.token })).status, 403);

	// Promoted admin Bob CAN promote/demote Cat and rename the group
	const catPromote = await t.api('PATCH', `/chats/${groupId}/admins/${cat.user._id}`, { token: bob.token, body: { admin: true } });
	assert.equal(catPromote.status, 200);
	assert.equal(catPromote.body.chat.admins.includes(cat.user._id), true);

	// Creator Ann can dismiss Bob as admin
	const demote = await t.api('PATCH', `/chats/${groupId}/admins/${bob.user._id}`, { token: ann.token, body: { admin: false } });
	assert.equal(demote.status, 200);
	assert.equal(demote.body.chat.admins.includes(bob.user._id), false);
});

test('offline group member receives delivery on connect; group attachments fan out; last leave deletes group', async () => {
	const eve = await t.register('Eve');
	const groupRes = await t.api('POST', '/chats/group', {
		token: ann.token,
		body: { name: 'OfflineTest', participantIds: [bob.user._id, eve.user._id] },
	});
	const groupId = groupRes.body.chat._id;

	const [a, b, c] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];

	// Ann sends while Eve is offline (and Bob has not acked delivery yet) -> stays 'sent'
	const msgId = '65f000000000000000000201';
	await new Promise((r) => a.emit('newMessage', { chatId: groupId, message: 'Catch up Eve', _id: msgId }, r));
	const beforeConnect = (await t.api('GET', `/messages/${groupId}`, { token: ann.token })).body.messages;
	assert.equal(beforeConnect.find((m) => m._id === msgId).status, 'sent');

	// Verify Eve has unreadCount 1; when Eve connects, server delivers pending messages and notifies Ann
	const eveChats = (await t.api('GET', '/chats', { token: eve.token })).body.chats;
	assert.equal(eveChats.find((x) => x._id === groupId).unreadCount, 1);
	const aDelivered = t.waitFor(a, 'messages_status');
	await t.socketFor(eve.token);
	assert.deepEqual(await aDelivered, { chatId: groupId, messageIds: [msgId], status: 'delivered' });

	// Attachment upload to a group fans out to all other members
	const attGroup = (
		await t.api('POST', '/chats/group', {
			token: ann.token,
			body: { name: 'Files', participantIds: [bob.user._id, cat.user._id] },
		})
	).body.chat._id;
	const bAtt = t.waitFor(b, 'newMessageReceived');
	const cAtt = t.waitFor(c, 'newMessageReceived');
	const form = new FormData();
	form.append('chatId', attGroup);
	form.append('files', new Blob(['group file'], { type: 'text/plain' }), 'group-notes.txt');
	const upRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(upRes.status, 201);
	assert.equal((await bAtt).attachments[0].name, 'group-notes.txt');
	assert.equal((await cAtt).attachments[0].name, 'group-notes.txt');

	// Last member leaving cleans up the empty group
	const duoId = (
		await t.api('POST', '/chats/group', {
			token: ann.token,
			body: { name: 'TempDuo', participantIds: [bob.user._id] },
		})
	).body.chat._id;
	assert.equal((await t.api('DELETE', `/chats/${duoId}/members/${bob.user._id}`, { token: bob.token })).status, 200);
	const lastLeave = await t.api('DELETE', `/chats/${duoId}/members/${ann.user._id}`, { token: ann.token });
	assert.equal(lastLeave.status, 200);
	assert.equal(lastLeave.body.removed, true);
	const annChats = (await t.api('GET', '/chats', { token: ann.token })).body.chats;
	assert.equal(annChats.some((x) => x._id === duoId), false);
});

test('1-to-1 chat between group members works independently without pairKey collision', async () => {
	const direct = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(direct.status, 201);
	assert.equal(direct.body.chat.isGroup, false);
});
