const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, socketA, socketB, secondTab;
const messageId = '65f000000000000000000021';

const react = (token, emoji, id = messageId, chat = chatId) =>
    t.api('PATCH', `/messages/${chat}/${id}/reaction`, {
        token,
        body: { emoji }
    });

const stored = async () => {
    const { body } = await t.api('GET', `/messages/${chatId}`, {
        token: ann.token
    });
    return body.messages.find((m) => m._id === messageId);
};

before(async () => {
    t = await startTestServer();
    ann = await t.register('Ann');
    bob = await t.register('Bob');
    cat = await t.register('Cat');

    chatId = (await t.api('POST', '/chats', {
        token: ann.token,
        body: { userId: bob.user._id }
    })).body.chat._id;

    otherChatId = (await t.api('POST', '/chats', {
        token: ann.token,
        body: { userId: cat.user._id }
    })).body.chat._id;

    socketA = await t.socketFor(ann.token);
    socketB = await t.socketFor(bob.token);
    secondTab = await t.socketFor(ann.token);

    const ack = await new Promise((resolve) => socketA.emit('newMessage', {
        chatId,
        message: 'Reaction test message',
        _id: messageId
    }, resolve));
    assert.equal(ack.ok, true);
});

after(async () => {
    if (t) await t.stop();
});

test('both participants and the sender’s second tab receive the same reaction', async () => {
    const [response, a, b, tab] = await Promise.all([
        // Register listeners before sending the request.
        Promise.resolve().then(() => react(ann.token, '👍')),
        t.waitFor(socketA, 'messageReactionsUpdated'),
        t.waitFor(socketB, 'messageReactionsUpdated'),
        t.waitFor(secondTab, 'messageReactionsUpdated')
    ]);

    assert.equal(response.status, 200);
    assert.deepEqual(a, b);
    assert.deepEqual(a, tab);
    assert.equal(a.messageId, messageId);
    assert.deepEqual(a.reactions, [
        { userId: ann.user._id, emoji: '👍' }
    ]);
    assert.deepEqual((await stored()).reactions, a.reactions);
});

test('users can change and remove their own reaction; both users can react', async () => {
    await react(ann.token, '❤️');
    await react(bob.token, '❤️');

    let message = await stored();
    assert.equal(message.reactions.length, 2);
    assert.ok(message.reactions.every((reaction) => reaction.emoji === '❤️'));

    // A request repeated by another tab never creates a duplicate.
    await Promise.all([
        react(ann.token, '😂'),
        react(ann.token, '😂')
    ]);

    message = await stored();
    assert.equal(message.reactions.filter((r) => r.userId === ann.user._id).length, 1);
    assert.equal(message.reactions.find((r) => r.userId === ann.user._id).emoji, '😂');

    assert.equal((await react(ann.token, null)).status, 200);
    assert.deepEqual((await stored()).reactions, [
        { userId: bob.user._id, emoji: '❤️' }
    ]);

    assert.equal((await react(bob.token, null)).status, 200);
    assert.deepEqual((await stored()).reactions, []);
});

test('simultaneous reactions from different participants are not lost', async () => {
    const results = await Promise.all([
        react(ann.token, '👍'),
        react(bob.token, '🙏')
    ]);
    assert.ok(results.every((result) => result.status === 200));
    const { reactions } = await stored();
    assert.equal(reactions.length, 2);
    assert.equal(reactions.find((r) => r.userId === ann.user._id).emoji, '👍');
    assert.equal(reactions.find((r) => r.userId === bob.user._id).emoji, '🙏');
});

test('reactions reject unauthenticated, invalid, outsider and cross-chat requests', async () => {
    assert.equal((await react(undefined, '👍')).status, 401);
    assert.equal((await react(cat.token, '👍')).status, 404);
    assert.equal((await react(ann.token, 'not-an-emoji')).status, 400);
    assert.equal((await react(ann.token, undefined)).status, 400);
    assert.equal((await react(ann.token, '👍', 'invalid')).status, 400);
    assert.equal((await react(ann.token, '👍', '65f000000000000000000099')).status, 404);
    assert.equal((await react(ann.token, '👍', messageId, otherChatId)).status, 404);

    const message = await stored();
    assert.equal(message.reactions.length, 2);
});
