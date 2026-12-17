const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const MessageReaction = require('../src/models/messageReaction.model');

let t, ann, bob, cat, chatId, messageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(chatRes.status, 201);
	chatId = chatRes.body.chat._id;

	const a = await t.socketFor(ann.token);
	const msgId = '65f000000000000000000101';
	const ack = await new Promise((r) => a.emit('newMessage', { chatId, message: 'React to me!', _id: msgId }, r));
	assert.equal(ack.ok, true);
	messageId = msgId;
});

after(() => t.stop());

test('reaction model enforces required fields and unique (message_id, user_id) constraint', async () => {
	const indexes = await MessageReaction.collection.indexes();
	const uniqueIdx = indexes.find((idx) => idx.key?.message_id === 1 && idx.key?.user_id === 1);
	assert.ok(uniqueIdx, 'unique compound index on (message_id, user_id) must exist');
	assert.equal(uniqueIdx.unique, true);

	await assert.rejects(
		MessageReaction.insertMany([
			{ message_id: messageId, user_id: ann.user._id, emoji: '👍' },
			{ message_id: messageId, user_id: ann.user._id, emoji: '❤️' },
		])
	);
	await MessageReaction.deleteMany({ message_id: messageId });
});

test('User A reacts, User B receives live, both select same emoji (count=2), change, remove, and persist across reload', async () => {
	const [sockA, sockB] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// 1 & 2. User A reacts with 👍; User B (and User A) receive message_reaction immediately
	const bEvt1 = t.waitFor(sockB, 'message_reaction');
	const aEvt1 = t.waitFor(sockA, 'message_reaction');
	const res1 = await t.api('POST', `/messages/${messageId}/reactions`, {
		token: ann.token,
		body: { emoji: '👍' },
	});
	assert.equal(res1.status, 200);
	assert.deepEqual(res1.body.reactions, [{ emoji: '👍', count: 1, userIds: [ann.user._id] }]);

	const [gotB1, gotA1] = await Promise.all([bEvt1, aEvt1]);
	assert.equal(gotB1.messageId, messageId);
	assert.equal(gotB1.chatId, chatId);
	assert.deepEqual(gotB1.reactions, [{ emoji: '👍', count: 1, userIds: [ann.user._id] }]);
	assert.deepEqual(gotA1.reactions, gotB1.reactions);

	// 3. Both users select the same emoji -> count becomes 2
	const aEvt2 = t.waitFor(sockA, 'message_reaction');
	const res2 = await t.api('POST', `/messages/${messageId}/reactions`, {
		token: bob.token,
		body: { emoji: '👍' },
	});
	assert.equal(res2.status, 200);
	assert.equal(res2.body.reactions.length, 1);
	assert.equal(res2.body.reactions[0].emoji, '👍');
	assert.equal(res2.body.reactions[0].count, 2);
	assert.deepEqual(res2.body.reactions[0].userIds.sort(), [ann.user._id, bob.user._id].sort());

	const gotA2 = await aEvt2;
	assert.equal(gotA2.reactions[0].count, 2);

	// 4. User A changes emoji from 👍 to ❤️ -> 👍 becomes 1 (Bob) and ❤️ becomes 1 (Ann)
	const bEvt3 = t.waitFor(sockB, 'message_reaction');
	const res3 = await t.api('PUT', `/messages/${messageId}/reactions`, {
		token: ann.token,
		body: { emoji: '❤️' },
	});
	assert.equal(res3.status, 200);
	assert.deepEqual(res3.body.reactions, [
		{ emoji: '👍', count: 1, userIds: [bob.user._id] },
		{ emoji: '❤️', count: 1, userIds: [ann.user._id] },
	]);
	const gotB3 = await bEvt3;
	assert.deepEqual(gotB3.reactions, res3.body.reactions);

	// Verify DB doc has required fields: id, message_id, user_id, emoji, created_at, updated_at
	const doc = await MessageReaction.findOne({ message_id: messageId, user_id: ann.user._id });
	assert.ok(doc);
	const json = doc.toJSON();
	assert.ok(json.id);
	assert.equal(String(json.message_id), messageId);
	assert.equal(String(json.user_id), ann.user._id);
	assert.equal(json.emoji, '❤️');
	assert.ok(json.created_at);
	assert.ok(json.updated_at);

	// 5. User A removes their reaction -> only Bob's 👍 remains
	const bEvt4 = t.waitFor(sockB, 'message_reaction');
	const res4 = await t.api('DELETE', `/messages/${messageId}/reactions`, { token: ann.token });
	assert.equal(res4.status, 200);
	assert.deepEqual(res4.body.reactions, [{ emoji: '👍', count: 1, userIds: [bob.user._id] }]);
	const gotB4 = await bEvt4;
	assert.deepEqual(gotB4.reactions, res4.body.reactions);

	// 6. Reload simulation: both users fetch message history and reaction endpoint and see identical persisted reactions
	const reloadA = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const reloadB = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.equal(reloadA.status, 200);
	assert.equal(reloadB.status, 200);
	assert.deepEqual(reloadA.body.messages[0].reactions, [{ emoji: '👍', count: 1, userIds: [bob.user._id] }]);
	assert.deepEqual(reloadB.body.messages[0].reactions, reloadA.body.messages[0].reactions);

	const getEndpoint = await t.api('GET', `/messages/${messageId}/reactions`, { token: bob.token });
	assert.equal(getEndpoint.status, 200);
	assert.equal(getEndpoint.body.userReaction, '👍');
	assert.deepEqual(getEndpoint.body.reactions, [{ emoji: '👍', count: 1, userIds: [bob.user._id] }]);
});

test('simultaneous requests from the same user do not create duplicate reactions', async () => {
	const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👍', '😂'];
	const results = await Promise.all(
		emojis.map((emoji) =>
			t.api('POST', `/messages/${messageId}/reactions`, {
				token: ann.token,
				body: { emoji },
			})
		)
	);
	assert.ok(results.every((r) => r.status === 200));

	const countForAnn = await MessageReaction.countDocuments({ message_id: messageId, user_id: ann.user._id });
	assert.equal(countForAnn, 1);

	const fetched = await t.api('GET', `/messages/${messageId}/reactions`, { token: ann.token });
	const totalUsersForMessage = fetched.body.reactions.reduce((sum, r) => sum + r.userIds.length, 0);
	const totalDocs = await MessageReaction.countDocuments({ message_id: messageId });
	assert.equal(totalUsersForMessage, totalDocs);
});

test('unauthorized users, unauthenticated requests, spoofed userIds, and invalid inputs are rejected', async () => {
	// Unauthenticated
	assert.equal((await t.api('GET', `/messages/${messageId}/reactions`)).status, 401);
	assert.equal((await t.api('POST', `/messages/${messageId}/reactions`, { body: { emoji: '👍' } })).status, 401);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reactions`)).status, 401);

	// Outsider (Cat is not in Ann-Bob chat)
	assert.equal((await t.api('GET', `/messages/${messageId}/reactions`, { token: cat.token })).status, 404);
	assert.equal((await t.api('POST', `/messages/${messageId}/reactions`, { token: cat.token, body: { emoji: '👍' } })).status, 404);
	assert.equal((await t.api('PUT', `/messages/${messageId}/reactions`, { token: cat.token, body: { emoji: '❤️' } })).status, 404);
	assert.equal((await t.api('DELETE', `/messages/${messageId}/reactions`, { token: cat.token })).status, 404);

	// Invalid message id & non-existent message id
	assert.equal((await t.api('POST', '/messages/not-an-id/reactions', { token: ann.token, body: { emoji: '👍' } })).status, 400);
	const missingId = new mongoose.Types.ObjectId().toString();
	assert.equal((await t.api('POST', `/messages/${missingId}/reactions`, { token: ann.token, body: { emoji: '👍' } })).status, 404);

	// Invalid emoji inputs: plain text, lone regional indicator, lone skin tone, multiple emojis, dangling ZWJ, whitespace
	for (const badEmoji of ['rocket', 'a', '1', '', '   ', '👍❤️', '🇺🇸🇮🇳', '\u{1F1FA}', '\u{1F3FB}', '👍\u200D', '\u200D👍', '👍🏽👍🏽']) {
		const badRes = await t.api('POST', `/messages/${messageId}/reactions`, {
			token: ann.token,
			body: { emoji: badEmoji },
		});
		assert.equal(badRes.status, 400, `expected 400 for invalid emoji ${JSON.stringify(badEmoji)}`);
	}
	assert.equal((await t.api('POST', `/messages/${messageId}/reactions`, { token: ann.token, body: {} })).status, 400);

	// Spoofed userId in request body is ignored; authenticated user (Ann) is used
	const spoofRes = await t.api('POST', `/messages/${messageId}/reactions`, {
		token: ann.token,
		body: { emoji: '🙏', userId: cat.user._id, user_id: cat.user._id },
	});
	assert.equal(spoofRes.status, 200);
	const allUserIds = spoofRes.body.reactions.flatMap((r) => r.userIds);
	assert.equal(allUserIds.includes(cat.user._id), false);
	assert.equal(allUserIds.includes(ann.user._id), true);
});

test('socket reaction handlers work and reject outsiders and invalid emojis', async () => {
	const [sockA, sockB, sockC] = [await t.socketFor(ann.token), await t.socketFor(bob.token), await t.socketFor(cat.token)];

	const bEvt = t.waitFor(sockB, 'message_reaction');
	const ackSet = await new Promise((r) => sockA.emit('react_message', { messageId, emoji: '😮', userId: cat.user._id }, r));
	assert.equal(ackSet.ok, true);
	const received = await bEvt;
	assert.ok(received.reactions.some((r) => r.emoji === '😮' && r.userIds.includes(ann.user._id)));

	const bRemoveEvt = t.waitFor(sockB, 'message_reaction');
	const ackDel = await new Promise((r) => sockA.emit('remove_reaction', { messageId }, r));
	assert.equal(ackDel.ok, true);
	const removed = await bRemoveEvt;
	assert.equal(removed.reactions.flatMap((r) => r.userIds).includes(ann.user._id), false);

	const outsiderAck = await new Promise((r) => sockC.emit('react_message', { messageId, emoji: '👍' }, r));
	assert.equal(outsiderAck.ok, false);

	const badEmojiAck = await new Promise((r) => sockA.emit('react_message', { messageId, emoji: 'not-an-emoji' }, r));
	assert.equal(badEmojiAck.ok, false);
});

test('supports all Unicode emoji categories, flags, skin tones, and combined ZWJ sequences live and after reload', async () => {
	const [sockA, sockB] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	const samples = [
		{ label: 'smileys and emotions', emoji: '🥳' },
		{ label: 'people and body', emoji: '🫶' },
		{ label: 'animals and nature', emoji: '🦊' },
		{ label: 'food and drinks', emoji: '🍕' },
		{ label: 'travel and places', emoji: '🚀' },
		{ label: 'activities', emoji: '⚽' },
		{ label: 'objects', emoji: '💡' },
		{ label: 'symbols', emoji: '✨' },
		{ label: 'country flag', emoji: '🇮🇳' },
		{ label: 'subdivision flag', emoji: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
		{ label: 'rainbow flag ZWJ', emoji: '🏳️‍🌈' },
		{ label: 'skin tone variation', emoji: '👍🏽' },
		{ label: 'skin tone ZWJ', emoji: '👩🏾‍💻' },
		{ label: 'combined family ZWJ', emoji: '👨‍👩‍👧‍👦' },
		{ label: 'heart on fire ZWJ', emoji: '❤️‍🔥' },
		{ label: 'Unicode 15.1 ZWJ', emoji: '🐦‍🔥' },
		{ label: 'Unicode 15.1 head shake', emoji: '🙂‍↔️' },
		{ label: 'Unicode 16.0 face', emoji: '🫩' },
		{ label: 'Unicode 16.0 flag', emoji: '🇨🇶' },
		{ label: 'mixed skin tone ZWJ', emoji: '🫱🏻‍🫲🏽' },
		{ label: 'keycap sequence', emoji: '1️⃣' },
	];

	// Clear any earlier reactions from previous tests on this message
	await t.api('DELETE', `/messages/${messageId}/reactions`, { token: ann.token });
	await t.api('DELETE', `/messages/${messageId}/reactions`, { token: bob.token });

	for (const { label, emoji } of samples) {
		const bEvt = t.waitFor(sockB, 'message_reaction');
		const aRes = await t.api('PUT', `/messages/${messageId}/reactions`, {
			token: ann.token,
			body: { emoji },
		});
		assert.equal(aRes.status, 200, `Ann should react with ${label} (${emoji})`);
		assert.deepEqual(aRes.body.reactions, [{ emoji, count: 1, userIds: [ann.user._id] }]);

		const liveB = await bEvt;
		assert.deepEqual(liveB.reactions, [{ emoji, count: 1, userIds: [ann.user._id] }]);

		// Enforce one reaction per user per message across every change
		const annDocCount = await MessageReaction.countDocuments({ message_id: messageId, user_id: ann.user._id });
		assert.equal(annDocCount, 1);
	}

	// Both users select the same combined ZWJ emoji -> count becomes 2 and persists on reload
	const finalEmoji = '👨‍👩‍👧‍👦';
	const bEvtFirst = t.waitFor(sockB, 'message_reaction');
	const aFinalRes = await t.api('PUT', `/messages/${messageId}/reactions`, {
		token: ann.token,
		body: { emoji: finalEmoji },
	});
	assert.equal(aFinalRes.status, 200);
	await bEvtFirst;

	const aEvt = t.waitFor(sockA, 'message_reaction');
	const bRes = await t.api('POST', `/messages/${messageId}/reactions`, {
		token: bob.token,
		body: { emoji: finalEmoji },
	});
	assert.equal(bRes.status, 200);
	assert.equal(bRes.body.reactions.length, 1);
	assert.equal(bRes.body.reactions[0].emoji, finalEmoji);
	assert.equal(bRes.body.reactions[0].count, 2);
	await aEvt;

	const reloadA = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	const reloadB = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
	assert.equal(reloadA.body.messages[0].reactions[0].emoji, finalEmoji);
	assert.equal(reloadA.body.messages[0].reactions[0].count, 2);
	assert.deepEqual(reloadB.body.messages[0].reactions, reloadA.body.messages[0].reactions);

	// Remove the combined emoji reaction for Ann -> count drops to 1
	const bRemove = t.waitFor(sockB, 'message_reaction');
	const delRes = await t.api('DELETE', `/messages/${messageId}/reactions`, { token: ann.token });
	assert.equal(delRes.status, 200);
	assert.deepEqual(delRes.body.reactions, [{ emoji: finalEmoji, count: 1, userIds: [bob.user._id] }]);
	assert.deepEqual((await bRemove).reactions, delRes.body.reactions);
});
