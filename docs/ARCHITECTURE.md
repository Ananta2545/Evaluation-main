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
| `newMessage` | `{ chatId, message, _id }` + ack `{ ok, error?, retryAfterMs? }` | text only; attachments go through REST; `retryAfterMs` is set when rate limited (see below) |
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

## Rate limiting

Socket rate limits and abuse protection live in `server/src/socket/rateLimit.js` and are kept in the server process's memory.

- **Keyed by user id, not socket id:** all open tabs and reconnects for a user share one budget.
- **Checked before any database work:** `newMessage`, `typing`, and `stopTyping` hit the limiter before `findChatFor` so a flood is refused in memory without querying MongoDB.
- **Token bucket:** each user gets a short burst that refills lazily at a steady rate, with separate buckets for messages and typing.

| Event | Default burst / steady rate | Env variables | Over limit |
| --- | --- | --- | --- |
| `newMessage` | 20 burst, 5 / s | `MESSAGE_BURST`, `MESSAGE_PER_SEC` | Not saved; ack `{ ok: false, error, retryAfterMs }` |
| `typing` / `stopTyping` | 10 burst, 2 / s | `TYPING_BURST`, `TYPING_PER_SEC` | Dropped silently (best effort) |

- **Spam guard & cool-down:** either sending the same trimmed text more than `SPAM_REPEAT_MAX` (default `5`) times within `SPAM_REPEAT_WINDOW_SECONDS` (`10` s), or hitting `ABUSE_STRIKES` (`30`) bucket refusals within `ABUSE_STRIKE_WINDOW_SECONDS` (`10` s), starts a cool-down of `ABUSE_COOLDOWN_SECONDS` (`30` s). During a cool-down, every `newMessage` is refused with `retryAfterMs` (without consuming tokens) and typing events are dropped.
- **Throttled, never disconnected:** sockets stay connected during rate limits and cool-downs so legitimate retries do not trigger reconnect storms. A periodic `60` s sweep removes only full buckets and expired guard state, so active limits are not reset by disconnecting.
- **Client handling:** `useConversation` marks refused messages `failed` (allowing "Not sent, tap to retry" once the wait ends) and shows one deduplicated warning toast (`id: 'rate-limited'`).
- **Scope & limitation:** `message_delivered`, `messages_read`, and REST attachment uploads (`POST /messages/attachments`) are not covered by these limits. Because counters live in process memory, running multiple server instances (see assignment D2) multiplies a user's effective limit by the number of instances; the limiter sits behind a small function interface in `server/src/socket/rateLimit.js` so it can be swapped for a Redis-backed store later.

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
