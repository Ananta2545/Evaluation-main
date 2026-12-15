const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Message = require('../src/models/message.model');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId;
const quarterlyIds = [];

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];

	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;

	// Seed 65 messages in Ann<->Bob so early matches fall outside the default latest-50 page
	const docs = [];
	const baseTime = Date.now() - 100_000;
	for (let i = 1; i <= 65; i++) {
		const isMatch = i <= 7;
		const content = isMatch ? `Quarterly review item #${i}` : `Regular chatter #${i}`;
		docs.push({
			chat: chatId,
			sender: i % 2 === 0 ? bob.user._id : ann.user._id,
			content,
			createdAt: new Date(baseTime + i * 1000),
			updatedAt: new Date(baseTime + i * 1000),
		});
	}
	docs.push({
		chat: chatId,
		sender: ann.user._id,
		content: 'See the example.com/c++ docs? 🙌',
		createdAt: new Date(baseTime + 66_000),
		updatedAt: new Date(baseTime + 66_000),
	});
	// Same keyword in a separate chat must never leak into Ann<->Bob searches
	docs.push({
		chat: otherChatId,
		sender: cat.user._id,
		content: 'Quarterly secret for Cat only',
		createdAt: new Date(baseTime + 67_000),
		updatedAt: new Date(baseTime + 67_000),
	});

	const inserted = await Message.insertMany(docs);
	for (let i = 0; i < 7; i++) quarterlyIds.push(String(inserted[i]._id));
});

after(() => t.stop());

test('Message model defines a chat-scoped text index on content', async () => {
	const indexes = await Message.collection.getIndexes();
	const hasChatContentText = Object.values(indexes).some(
		(spec) => Array.isArray(spec) && spec.some(([k, v]) => k === 'chat' && v === 1) && spec.some(([k, v]) => k === '_fts' && v === 'text')
	);
	assert.equal(hasChatContentText, true);
});

test('search paginates matches newest-first and isolates chats', async () => {
	const page1 = await t.api('GET', `/messages/${chatId}/search?q=quarterly&limit=3`, { token: ann.token });
	assert.equal(page1.status, 200);
	assert.equal(page1.body.total, 7);
	assert.equal(page1.body.hasMore, true);
	assert.deepEqual(
		page1.body.matches.map((m) => m.content),
		['Quarterly review item #7', 'Quarterly review item #6', 'Quarterly review item #5']
	);

	const cursor1 = page1.body.matches[page1.body.matches.length - 1]._id;
	const page2 = await t.api('GET', `/messages/${chatId}/search?q=quarterly&limit=3&before=${cursor1}`, { token: bob.token });
	assert.equal(page2.status, 200);
	assert.equal(page2.body.total, 7);
	assert.equal(page2.body.hasMore, true);
	assert.deepEqual(
		page2.body.matches.map((m) => m.content),
		['Quarterly review item #4', 'Quarterly review item #3', 'Quarterly review item #2']
	);

	const cursor2 = page2.body.matches[page2.body.matches.length - 1]._id;
	const page3 = await t.api('GET', `/messages/${chatId}/search?q=quarterly&limit=3&before=${cursor2}`, { token: ann.token });
	assert.equal(page3.status, 200);
	assert.equal(page3.body.hasMore, false);
	assert.deepEqual(
		page3.body.matches.map((m) => m.content),
		['Quarterly review item #1']
	);
});

test('search supports partial words, regex metacharacters, and emojis', async () => {
	const partial = await t.api('GET', `/messages/${chatId}/search?q=quart`, { token: ann.token });
	assert.equal(partial.status, 200);
	assert.equal(partial.body.total, 7);

	const special = await t.api('GET', `/messages/${chatId}/search?q=${encodeURIComponent('c++')}`, { token: ann.token });
	assert.equal(special.status, 200);
	assert.equal(special.body.total, 1);
	assert.match(special.body.matches[0].content, /example\.com\/c\+\+/);

	const emoji = await t.api('GET', `/messages/${chatId}/search?q=${encodeURIComponent('🙌')}`, { token: ann.token });
	assert.equal(emoji.status, 200);
	assert.equal(emoji.body.total, 1);
});

test('unloaded search match can be jumped to via around and stepped forward via after', async () => {
	const latest = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const oldestId = quarterlyIds[0];
	assert.equal(latest.body.messages.some((m) => m._id === oldestId), false);

	const targetId = quarterlyIds[4]; // item #5
	const around = await t.api('GET', `/messages/${chatId}?around=${targetId}&limit=5`, { token: ann.token });
	assert.equal(around.status, 200);
	assert.equal(around.body.hasMore, true);
	assert.equal(around.body.hasNewer, true);
	assert.deepEqual(
		around.body.messages.map((m) => m.content),
		['Quarterly review item #3', 'Quarterly review item #4', 'Quarterly review item #5', 'Quarterly review item #6', 'Quarterly review item #7']
	);

	const lastLoaded = around.body.messages[around.body.messages.length - 1]._id;
	const afterPage = await t.api('GET', `/messages/${chatId}?after=${lastLoaded}&limit=3`, { token: ann.token });
	assert.equal(afterPage.status, 200);
	assert.equal(afterPage.body.hasNewer, true);
	assert.deepEqual(
		afterPage.body.messages.map((m) => m.content),
		['Regular chatter #8', 'Regular chatter #9', 'Regular chatter #10']
	);
});

test('search and jump endpoints enforce auth, participation, and query validation', async () => {
	assert.equal((await t.api('GET', `/messages/${chatId}/search?q=quarterly`)).status, 401);
	assert.equal((await t.api('GET', `/messages/${chatId}/search?q=quarterly`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${chatId}?around=${quarterlyIds[0]}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${chatId}/search?q=%20%20`, { token: ann.token })).status, 400);
	assert.equal((await t.api('GET', `/messages/${chatId}/search?q=quarterly&before=bad-id`, { token: ann.token })).status, 400);
	assert.equal((await t.api('GET', `/messages/${chatId}?around=bad-id`, { token: ann.token })).status, 400);
	assert.equal((await t.api('GET', `/messages/${chatId}?before=${quarterlyIds[0]}&around=${quarterlyIds[1]}`, { token: ann.token })).status, 400);
});
