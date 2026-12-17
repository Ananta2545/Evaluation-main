const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');

let t, ann, bob, chat;

before(async () => {
	t = await startTestServer();
	await Message.syncIndexes();
	[ann, bob] = [await t.register('Ann'), await t.register('Bob')];
	chat = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat;
});
after(() => t.stop());

const search = (token, q, extra = '') =>
	t.api('GET', `/messages/${chat._id}/search?q=${encodeURIComponent(q)}${extra}`, { token });

test('search finds paginated matches (including messages not loaded yet) and respects visibility', async () => {
	const indexes = await Message.collection.indexes();
	assert.ok(indexes.some((i) => i.name === 'chat_content_text' && i.key?._fts === 'text'));

	for (let i = 1; i <= 5; i += 1) {
		await Message.create({ chat: chat._id, sender: ann.user._id, content: `Invoice ${i} is ready` });
		await Message.create({ chat: chat._id, sender: bob.user._id, content: `Unrelated note ${i}` });
	}

	const first = (await search(ann.token, 'INVOICE', '&limit=3')).body;
	assert.equal(first.total, 5);
	assert.equal(first.matches.length, 3);
	assert.equal(first.hasMore, true);
	assert.deepEqual(first.matches.map((m) => m.content), ['Invoice 5 is ready', 'Invoice 4 is ready', 'Invoice 3 is ready']);

	const second = (await search(ann.token, 'invoice', `&limit=3&before=${first.matches[2]._id}`)).body;
	assert.equal(second.total, 5);
	assert.equal(second.hasMore, false);
	assert.deepEqual(second.matches.map((m) => m.content), ['Invoice 2 is ready', 'Invoice 1 is ready']);

	const loaded = (await t.api('GET', `/messages/${chat._id}?limit=2`, { token: ann.token })).body.messages;
	const loadedIds = new Set(loaded.map((m) => m._id));
	const notLoaded = [...first.matches, ...second.matches].find((m) => !loadedIds.has(m._id));
	assert.ok(notLoaded, 'a search match must exist outside the first loaded page');

	// Short queries fall back to regex (text indexes ignore very short terms).
	await Message.create({ chat: chat._id, sender: ann.user._id, content: 'hi magnet' });
	const short = (await search(bob.token, 'hi')).body;
	assert.ok(short.matches.some((m) => m.content === 'hi magnet'));

	// Deleted-for-me and globally deleted messages are hidden from search.
	await Message.create({ chat: chat._id, sender: ann.user._id, content: 'confidential note', deletedFor: [bob.user._id] });
	await Message.create({ chat: chat._id, sender: ann.user._id, content: 'confidential gone', isDeleted: true, deletedAt: new Date() });
	const annResult = (await search(ann.token, 'confidential')).body;
	assert.deepEqual(annResult.matches.map((m) => m.content), ['confidential note']);
	const bobResult = (await search(bob.token, 'confidential')).body;
	assert.equal(bobResult.total, 0);

	// Outsider / invalid query.
	const outsider = await t.register('Cat');
	assert.equal((await search(outsider.token, 'confidential')).status, 404);
	assert.equal((await search(ann.token, '   ')).status, 400);
});
