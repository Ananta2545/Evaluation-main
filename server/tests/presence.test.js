const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

test('only the last tab going offline publishes the persisted time to chat partners', { timeout: 120000 }, async (t) => {
	const { api, register, socketFor, waitFor, stop } = await startTestServer();
	t.after(stop);
	const [ann, bob, cat] = await Promise.all(['Ann', 'Bob', 'Cat'].map(register));
	const userId = bob.user._id;
	const { body: { chat } } = await api('POST', '/chats', { token: ann.token, body: { userId } });
	const partner = async () => (await api('GET', '/chats/' + chat._id, { token: ann.token })).body.chat.partner;
	assert.equal(chat.partner.lastSeenAt, null);

	const viewer = await socketFor(ann.token);
	const outsider = await socketFor(cat.token);
	const leaks = [];
	outsider.on('isOnline', (event) => leaks.push(event));
	const events = [];
	viewer.on('isOnline', (event) => events.push(event));
	const online = waitFor(viewer, 'isOnline');
	const first = await socketFor(bob.token);
	assert.deepEqual(await online, { userId, online: true });
	const { socket: second, online: partners } = await socketFor(bob.token, { withPresence: true });
	assert.deepEqual(partners, [ann.user._id]);
	first.close();
	// Wait for a round trip from the remaining tab before checking presence.
	const typing = waitFor(viewer, 'typing');
	second.emit('typing', { chatId: chat._id });
	await typing;
	assert.equal((await partner()).online, true);
	assert.equal((await partner()).lastSeenAt, null);

	const offline = waitFor(viewer, 'isOnline');
	const stopped = waitFor(viewer, 'stopTyping');
	const before = Date.now();
	second.close();
	assert.deepEqual(await stopped, { chatId: chat._id, senderId: userId });
	const event = await offline;
	const time = Date.parse(event.lastSeenAt);
	assert.ok(time >= before && time <= Date.now());
	assert.deepEqual(event, { userId, online: false, lastSeenAt: new Date(time).toISOString() });
	assert.equal(events.length, 2);
	const refreshed = await partner();
	assert.equal(refreshed.online, false);
	assert.equal(refreshed.lastSeenAt, event.lastSeenAt);
	const list = (await api('GET', '/chats', { token: ann.token })).body.chats;
	assert.equal(list[0].partner.lastSeenAt, event.lastSeenAt);

	// A viewer who missed the disconnect gets the same time on reconnect.
	viewer.close();
	const { socket: reconnected, offline: missed } = await socketFor(ann.token, { withPresence: true });
	assert.deepEqual(missed, [{ userId, lastSeenAt: event.lastSeenAt }]);
	const back = waitFor(reconnected, 'isOnline');
	const bobAgain = await socketFor(bob.token);
	assert.deepEqual(await back, { userId, online: true });

	assert.deepEqual(leaks, []);
	const search = await api('GET', '/users?search=Bob', { token: cat.token });
	assert.equal(search.body.users[0]._id, userId);
	assert.equal('lastSeenAt' in search.body.users[0], false);
	const done = waitFor(reconnected, 'isOnline');
	// Close the remaining tab and let its write finish before tearing down MongoDB.
	bobAgain.close();
	await done;
});
