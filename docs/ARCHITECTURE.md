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
| User | name, email, passwordHash, avatarUrl, about, lastSeenAt |
| Chat | participants[2], pairKey (unique "idA:idB", so a pair has one chat), lastActivityAt |
| Message | chat, sender, content (max 4000), attachments[], type (`text`), status (`sent` / `delivered` / `read`) |

## Sending a message

```
sender app                              server                                  receiver app
 1. makes id, shows message "sending"
 2. emit newMessage {chatId,message,_id} ─►
                                          checks sender is in the chat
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
| `newMessage` | `{ chatId, message, _id }` + ack `{ ok, error? }` | text only; attachments go through REST |
| `message_delivered` | `{ chatId, messageIds }` | |
| `messages_read` | `{ chatId, messageIds }` | |
| `typing` / `stopTyping` | `{ chatId }` | |

Server → client

| Event | Payload | To |
| --- | --- | --- |
| `messageSent` | message DTO | the sender's apps |
| `newMessageReceived` | message DTO | the receiver's apps |
| `messages_status` | `{ chatId, messageIds, status }` | the sender's apps |
| `typing` / `stopTyping` | `{ chatId, senderId }` | the other person |
| `isOnline` | `{ userId, online }` | people who share a chat with that user |
| `onlineUsers` | `[userId]` | the socket that just connected |

## REST API

| Method and path | Purpose |
| --- | --- |
| `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | accounts |
| `GET /users?search=` | people to chat with |
| `GET /chats` | my chats with `lastMessage` and `unreadCount` |
| `POST /chats {userId}` | open (or create) the chat with someone |
| `GET /chats/:chatId` | one chat |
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

- New message kinds: `Message.type` enum, `messageDto.js`, `MessageBubble.tsx`.
- Anything that changes a message after sending (edit, delete, react): a new socket event to the other person, plus REST/socket handler that checks the sender and the chat.
- The inbox preview: `listChats` in `chat.controller.js` and `applyMessage` in `useChatInbox.ts`.

## C3: Browser notifications and unread title

The authenticated `newMessageReceived` event already carries the message and chat IDs. The client uses it to update the inbox and show an opt-in native desktop notification only when the document is hidden. No additional server event or schema is required. Notification text deliberately hides message content. The notification click focuses the tab and opens the corresponding chat. A bounded ID set and stable notification tag reduce duplicates. Desktop notifications require HTTPS (or localhost) and browser support; mobile browsers requiring a service worker and closed-tab push are not supported.

The title derives from the sum of inbox unread badges, e.g. `(3) Vedaz Chat`. A selected chat is only marked read while visible. The inbox reconciles with the REST API after reconnect or returning to the tab.

Run the dependency-free policy tests with `node --test client/tests/notificationPolicy.test.mjs` from the project root. For manual verification, log in as two users in separate browser profiles, grant permission as the receiver, hide that tab, send messages, verify the native notification and title count, click it, and confirm the target chat opens and its count clears. Also test a visible chat, denied permission, and a reconnect.

The bell toggles desktop alerts on and off after permission is granted. The per-account browser preference is saved locally and shared across tabs on the same origin; muting never changes unread counts or revokes browser permissions.
