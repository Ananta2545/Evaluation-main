# Architecture

## The big picture

```
 Browser A ──REST──┐                       ┌── MongoDB (users, chats, messages)
 Browser A ─socket─┤                       │
                   ├── Express + Socket.IO ┤
 Browser B ─socket─┤        (server)       └── /uploads (attachment files on disk)
 Browser B ──REST──┘
```

- **REST** (`/api`) loads things: chat list, a page of messages, find people, upload files, log in.
- **Socket.IO** carries everything live: new messages, ticks, typing, who is online.
- A person has one socket **room**, `user:<id>`. Every open app of that person (phone and laptop) joins it, so an event sent
  to the room reaches all of them. `server/src/socket/realtime.js` is the only place that knows about rooms.
  (One server process only. Scaling out needs the Redis adapter: see assignment D2.)

## Data model

| Model | Fields |
| --- | --- |
| User | publicKey, keyBackup (encrypted private key), name, email, passwordHash, avatarUrl, about, lastSeenAt |
| Chat | keyEpoch, needsRotation, keys[] (the chat key wrapped for each member), isGroup, participants (2 for a one-to-one chat, 1 to 50 for a group), pairKey (one-to-one only: unique "idA:idB", so a pair has one chat), name / admins / createdBy (groups only), lastActivityAt |
| Message | chat, sender, `enc` (the encrypted text: `{ epoch, iv, ct }`), `content` (only for system notices), attachments[], type (`text` or `system`), status (`sent` / `delivered` / `read`), recipients[], deliveredTo[], readBy[] |

**Groups.** A group has a name, one or more admins and up to 50 members. Only admins rename, add, remove and promote; anyone can
leave. A group always keeps an admin: when the last one goes, the member who has been in the group longest takes over. When the
last person leaves, the group and its messages are deleted. Every change is also written into the chat as a `system` message
("Ann added Bob") that everyone sees live. System messages have no ticks and are never "unread".

**Who sees what.** A message stores `recipients`: the other members *at the moment it was sent*. A member only sees messages they
sent or that were sent to them, so someone added later sees no history, and removed people lose access to the whole chat.

**Ticks in a group.** `deliveredTo` and `readBy` record each person. `status` is for everyone: it becomes `delivered` when every
recipient has the message and `read` only when every recipient has read it. People who left don't hold it back (when someone
leaves, `refreshStatuses` re-checks the messages that were waiting for them). In a one-to-one chat this is the same as before.

## Sending a message

```
sender app                              server                                  receiver app
 1. makes id, encrypts the text, shows message "sending"
 2. emit newMessage {chatId,enc,_id} ─►
                                          checks sender is in the chat and the envelope uses the chat's current key
                                          saves Message (same _id), bumps chat.lastActivityAt
                      ◄─ messageSent ─────  to the sender's apps  (→ "sent")
                                          ───────── newMessageReceived ─────────►  shows it
                                                                                  3. emit message_delivered
                      ◄─ messages_status {delivered} ◄──────────────────────────
                                                                                  4. chat on screen → messages_read
                      ◄─ messages_status {read} ◄───────────────────────────────
```

- **Message ids come from the sender's app** (a MongoDB-style hex id). The message has its final id before the server sees it, so
  `messageSent` replaces the optimistic copy and a **retry can never create a duplicate**: the server stores an id once.
- No answer within 10 s → the message becomes `failed` and shows a retry button.
- **Status only moves forward** (`sent < delivered < read`). On the server `advanceStatus` filters on this; on the client `mergeMessages` does.
- If the receiver was offline, their messages become `delivered` when they connect.

## Socket events

Client → server

| Event | Payload | Notes |
| --- | --- | --- |
| `newMessage` | `{ chatId, enc, _id }` + ack `{ ok, error?, code? }` | the text, already encrypted by the sender's app (plaintext is refused); attachments go through REST |
| `message_delivered` | `{ chatId, messageIds }` | |
| `messages_read` | `{ chatId, messageIds }` | |
| `typing` / `stopTyping` | `{ chatId }` | |

Server → client

| Event | Payload | To |
| --- | --- | --- |
| `messageSent` | message DTO | the sender's apps |
| `newMessageReceived` | message DTO | the apps of every other member |
| `messages_status` | `{ chatId, messageIds, status }` | the sender's apps (in a group: only when the status changes for everyone) |
| `chatKeysChanged` | `{ chatId }` | every member, when a chat key was made or shared, or someone's keys were reset |
| `chatUpdated` | chat DTO (name, `members`, `admins`) | every current member, when a group changes |
| `removedFromChat` | `{ chatId }` | a person who was removed from a group or left it |
| `typing` / `stopTyping` | `{ chatId, senderId }` | every other member |
| `isOnline` | `{ userId, online }` | people who share a chat (one-to-one or group) with that user |
| `onlineUsers` | `[userId]` | the socket that just connected |

## REST API

| Method and path | Purpose |
| --- | --- |
| `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | accounts |
| `GET /users?search=` | people to chat with |
| `GET /chats` | my chats with `lastMessage` and `unreadCount` |
| `POST /chats {userId}` | open (or create) the chat with someone |
| `GET /chats/:chatId` | one chat |
| `POST /chats/groups {name, userIds[]}` | create a group; the caller is its admin |
| `PATCH /chats/:chatId {name}` | rename a group (admin) |
| `POST /chats/:chatId/members {userIds[]}` | add people (admin) |
| `DELETE /chats/:chatId/members/:userId` | remove someone (admin), or leave (`userId` is yours) |
| `PATCH /chats/:chatId/members/:userId {admin}` | make someone an admin, or take it away (admin) |
| `GET /keys/me`, `PUT /keys/me`, `PUT /keys/me/backup`, `GET /keys?ids=` | encryption keys (see [E2EE.md](E2EE.md)) |
| `GET /chats/:chatId/keys`, `POST /chats/:chatId/keys` | the chat's wrapped keys; make a new key or share the current one |
| `GET /messages/:chatId?limit&before` | a page of messages, oldest first. `before` = id of the oldest you have. Returns `hasMore` |
| `PUT /messages/read/:chatId` | mark everything from the other person as read |
| `POST /messages/attachments` | multipart: `chatId`, `id?`, `content?`, `files[]` |

All routes except register/login need `Authorization: Bearer <token>`. Sockets send the token in `auth.token`.

## Client

- `useChatInbox(openChatId)` owns the chat list (React Query cache key `['chats']`) and updates it from socket events, so the list
  and the badges stay right without refetching. It also sends `message_delivered` / `messages_read`.
- `useConversation(chatId)` owns the messages of the open chat: loading, sending, retry, ticks, typing.
- The page (`ChatsPage`) shows the list and the open chat side by side on desktop and one at a time on a phone.

## Where to hook in

- New message kinds: `Message.type` enum, `messageDto.js`, `ConversationView.tsx`.
- Changing who is in a chat: `group.controller.js` (checks the caller with `requireGroupFor`), then `groupService.broadcastChat` + `announce`.
- Anything that changes a message after sending (edit, delete, react): a new socket event to the other person, plus REST/socket handler that checks the sender and the chat.
- The inbox preview: `listChats` in `chat.controller.js` and `applyMessage` in `useChatInbox.ts`.

## Upgrading an existing database

`pairKey` is now optional (groups have none), so its unique index must be sparse. On a database created before groups, drop the old
index once and let the server recreate it: `db.chats.dropIndex('pairKey_1')`. Existing one-to-one chats and messages keep working
as they are (messages without `recipients` are treated as sent to the other person).
