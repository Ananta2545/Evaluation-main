// starts an isolated server and temporary database. The sender and receiver share a chat; 

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Message = require('../src/models/message.model');
const { startTestServer } = require('./helpers');

let t, sender, receiver, outsider, chatId;

before(async () => {
  t = await startTestServer();
  sender = await t.register('Sender');
  receiver = await t.register('Receiver');
  outsider = await t.register('Outsider');

  const { body } = await t.api('POST', '/chats', {
    token: sender.token,
    body: { userId: receiver.user._id },
  });

  chatId = body.chat._id;
});

after(() => t.stop());

const createMessage = (extra = {}) =>
  Message.create({
    chat: chatId,
    sender: sender.user._id,
    content: 'Original text',
    ...extra,
  });

const edit = (messageId, token, content) =>
  t.api('PATCH', `/messages/${chatId}/${messageId}`, {
    token,
    body: { content },
  });

// This also checks that both users receive the event, reloading the history returns edited text, and the latest-message preview is correct.
// we register socket listner before edit so we dont miss events
test('sender can edit; both users receive the edit and it persists', async () => {
  const message = await createMessage();
  const a = await t.socketFor(sender.token);
  const b = await t.socketFor(receiver.token);

  const senderEvent = t.waitFor(a, 'messageEdited');
  const receiverEvent = t.waitFor(b, 'messageEdited');

  const response = await edit(
    message.id,
    sender.token,
    '  Updated text  '
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.message.content, 'Updated text');
  assert.ok(response.body.message.editedAt);

  const events = await Promise.all([senderEvent, receiverEvent]);
  for (const event of events) {
    assert.equal(event._id, message.id);
    assert.equal(event.content, 'Updated text');
  }

  const history = await t.api('GET', `/messages/${chatId}`, {
    token: receiver.token,
  });
  const saved = history.body.messages.find((m) => m._id === message.id);

  assert.equal(saved.content, 'Updated text');
  assert.equal(saved.editedAt, response.body.message.editedAt);

  const inbox = await t.api('GET', '/chats', {
    token: receiver.token,
  });
  assert.equal(inbox.body.chats[0].lastMessage.content, 'Updated text');
});

test('receiver, outsider and unauthenticated users cannot edit', async () => {
  const message = await createMessage();

  assert.equal(
    (await edit(message.id, receiver.token, 'Changed')).status,
    403
  );
  assert.equal(
    (await edit(message.id, outsider.token, 'Changed')).status,
    404
  );
  assert.equal(
    (await edit(message.id, undefined, 'Changed')).status,
    401
  );

  const saved = await Message.findById(message.id);
  assert.equal(saved.content, 'Original text');
  assert.equal(saved.editedAt, null);
});

test('messages older than 15 minutes cannot be edited', async () => {
  const message = await createMessage({
    createdAt: new Date(Date.now() - 16 * 60 * 1000),
  });

  const response = await edit(message.id, sender.token, 'Too late');

  assert.equal(response.status, 403);
  const saved = await Message.findById(message.id);
  assert.equal(saved.content, 'Original text');
  assert.equal(saved.editedAt, null);
});

test('empty, oversized and non-string content is rejected', async () => {
  const message = await createMessage();

  for (const content of ['', '   ', 'x'.repeat(4001), 123, null]) {
    const response = await edit(message.id, sender.token, content);
    assert.equal(response.status, 400);
  }

  const saved = await Message.findById(message.id);
  assert.equal(saved.content, 'Original text');
});
