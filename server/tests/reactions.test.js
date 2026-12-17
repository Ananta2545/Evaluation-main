const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, msgId, a1, a2, b;

before(async () => {
    t = await startTestServer();
    [ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
    const chatRes = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
    chatId = chatRes.body.chat._id;

    [a1, a2, b] = [await t.socketFor(ann.token), await t.socketFor(ann.token), await t.socketFor(bob.token)];
    msgId = '65f000000000000000000101';
    const ack = await new Promise((r) => a1.emit('newMessage', { chatId, message: 'hello reactions', _id: msgId }, r));
    assert.equal(ack.ok, true);
});
after(() => t.stop());

test('reaction route requires authentication', async () => {
    const res = await t.api('PUT', `/messages/${msgId}/reaction`, { body: { emoji: '👍' } });
    assert.equal(res.status, 401);
});

test('invalid message ids, unsupported emojis, and missing messages are refused', async () => {
    assert.equal((await t.api('PUT', '/messages/not-an-id/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 400);
    assert.equal((await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '🤡' } })).status, 400);
    assert.equal((await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: 123 } })).status, 400);
    assert.equal((await t.api('PUT', '/messages/65f000000000000000000999/reaction', { token: ann.token, body: { emoji: '👍' } })).status, 404);
});

test('an outsider cannot react to a message', async () => {
    const res = await t.api('PUT', `/messages/${msgId}/reaction`, { token: cat.token, body: { emoji: '👍' } });
    assert.equal(res.status, 404);
});

test('reacting broadcasts live to both users and extra open tabs, and persists on reload', async () => {
    const evA1 = t.waitFor(a1, 'messageReaction');
    const evA2 = t.waitFor(a2, 'messageReaction');
    const evB = t.waitFor(b, 'messageReaction');

    const res = await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '👍' } });
    assert.equal(res.status, 200);
    const expected = { chatId, messageId: msgId, reactions: [{ userId: ann.user._id, emoji: '👍' }] };
    assert.deepEqual(await Promise.all([evA1, evA2, evB]), [expected, expected, expected]);

    const loaded = await t.api('GET', `/messages/${chatId}`, { token: bob.token });
    assert.deepEqual(loaded.body.messages[0].reactions, expected.reactions);
});

test('switching keeps one reaction per user, both users can react, toggling and null clear only yours', async () => {
    const switchedEv = t.waitFor(b, 'messageReaction');
    const switched = await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '❤️' } });
    assert.deepEqual((await switchedEv).reactions, [{ userId: ann.user._id, emoji: '❤️' }]);
    assert.deepEqual(switched.body.reactions, [{ userId: ann.user._id, emoji: '❤️' }]);

    const bobReact = await t.api('PUT', `/messages/${msgId}/reaction`, { token: bob.token, body: { emoji: '😂' } });
    assert.equal(bobReact.body.reactions.length, 2);

    const toggledOff = await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '❤️' } });
    assert.deepEqual(toggledOff.body.reactions, [{ userId: bob.user._id, emoji: '😂' }]);

    await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '🙏' } });
    const cleared = await t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: null } });
    assert.deepEqual(cleared.body.reactions, [{ userId: bob.user._id, emoji: '😂' }]);
});

test('concurrent reaction requests never duplicate a user reaction', async () => {
    await Promise.all([
        t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '😮' } }),
        t.api('PUT', `/messages/${msgId}/reaction`, { token: ann.token, body: { emoji: '😮' } }),
    ]);
    const loaded = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
    const mine = loaded.body.messages[0].reactions.filter((r) => r.userId === ann.user._id);
    assert.ok(mine.length <= 1);
});