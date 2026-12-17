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
                                          checks the sender's limits (no database work yet)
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
| `newMessage` | `{ chatId, message, _id }` + ack `{ ok: true }` or `{ ok: false, code, error, retryAfterMs? }` | text only; attachments go through REST |
| `message_delivered` | `{ chatId, messageIds }` | dropped over the limit |
| `messages_read` | `{ chatId, messageIds }` | dropped over the limit |
| `typing` / `stopTyping` | `{ chatId }` + optional ack, like `newMessage`'s | dropped over the limit |

Every event is limited per person: see [Limits and abuse protection](#limits-and-abuse-protection).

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
| `POST /messages/attachments` | multipart: `chatId`, `id?`, `content?`, `files[]`. At most 20 a minute per person (429) |

All routes except register/login need `Authorization: Bearer <token>`. Sockets send the token in `auth.token`.

## Limits and abuse protection

A script can send 1000 messages a second, and each one costs the server about four database operations. So every socket
event is counted per person **before any database work**, and an event over the limit is refused almost for free.

| What | Limit | Over the limit |
| --- | --- | --- |
| `newMessage` | a burst of 10, then 1 a second | ack `RATE_LIMITED` with `retryAfterMs`; nothing is saved |
| The same text (10+ characters), in any chats | 3 a minute | ack `DUPLICATE` |
| Refused messages | 20 in 10 s | muted for 60 s: every message gets `MUTED` with `retryAfterMs` |
| `typing` / `stopTyping` | a burst of 5, then 1 a second | dropped (ack `RATE_LIMITED` if the app asked for one) |
| `message_delivered` / `messages_read` | a burst of 100, then 20 a second | dropped |
| Open sockets of one person | 10 | the connection is refused with `too_many_connections` |
| One socket packet | 64 KB (Socket.IO's default is 1 MB) | the socket is closed |
| `POST /messages/attachments` | 20 a minute per person | HTTP 429 |

The numbers are `DEFAULT_LIMITS` in `server/src/services/abuseGuard.js`. Tests pass smaller ones: `setupSocket(server, { limits })`.

- **Token buckets** (`server/src/utils/rateLimiter.js`): every person has a bucket that holds a burst of tokens and refills at a
  steady rate. An event takes a token; an empty bucket says how long until the next one (`retryAfterMs`). The refill is worked
  out when a token is taken, so there are no timers.
- **Per person, not per socket**: all the apps of a person share their buckets, so more tabs or a reconnect gain nothing.
- **Why a person never notices**: nobody types more than one message a second for long, the burst covers quick runs like
  "hi / how are you / ?", and the app sends `typing` at most once every 2.5 s.
- **Spam guard**: the same text over and over (one message pasted into many chats) is refused even when it comes slowly.
  Case and spaces don't matter. Short texts like "ok" are not counted, and a message sent again with the same `_id` (the retry
  button) never counts.
- **Mute**: nobody gets 20 messages refused in 10 s by typing, but a script does at once. It is then answered `MUTED` for 60 s
  with no other checks, and the server logs `[abuse] <userId> muted for 60 s` once.
- **Payloads are never trusted**: every handler reads its payload inside `try`, so `null` or a string cannot crash the server.

A refused event's ack is `{ ok: false, code, error, retryAfterMs? }`. `error` is a sentence the app can show as is.

| `code` | Meaning |
| --- | --- |
| `EMPTY` | no text (or not a string) |
| `TOO_LONG` | more than 4000 characters |
| `NOT_FOUND` | no such chat, or not yours |
| `RATE_LIMITED` | too fast: try again after `retryAfterMs` |
| `DUPLICATE` | the same text too often: `retryAfterMs` is when its oldest copy is a minute old |
| `MUTED` | too many refused messages: `retryAfterMs` is when the mute ends |
| `SERVER_ERROR` | something failed on the server: try again |

In the app, a message refused with `RATE_LIMITED` stays "sending" and goes again once, after `retryAfterMs`, with the same id.
Any other refusal marks it failed (with the retry button) and shows `error` in a toast. A tab refused with
`too_many_connections` says so in a toast.

The counts live in the memory of the server process and start over when it restarts. With several servers (assignment D2) they
would move to Redis, so that all servers count together.

**See it work**: run `npm run dev:memory`, then in another terminal:

```bash
npm run flood -w server              # asha sends ben 1000 messages a second for 10 s
npm run flood -w server -- --same    # the same text every time: the spam guard
```

Each second it prints how many messages were accepted and refused, and how long chitra waited for the answer to her own
message (she sends dev one a second). Expect 10 `ok`, 20 `RATE_LIMITED`, then only `MUTED`, while chitra's answers take a few
milliseconds. With `--same`: 3 `ok`, 7 `DUPLICATE`, 13 `RATE_LIMITED`, then `MUTED`. Asha stays muted for 60 s after a run.
Options: `--rate`, `--seconds`, `--url`.

## Client

- `useChatInbox(openChatId)` owns the chat list (React Query cache key `['chats']`) and updates it from socket events, so the list
  and the badges stay right without refetching. It also sends `message_delivered` / `messages_read`.
- `useConversation(chatId)` owns the messages of the open chat: loading, sending, retry, ticks, typing.
- The page (`ChatsPage`) shows the list and the open chat side by side on desktop and one at a time on a phone.

## Where to hook in

- New message kinds: `Message.type` enum, `messageDto.js`, `MessageBubble.tsx`.
- Anything that changes a message after sending (edit, delete, react): a new socket event to the other person, plus REST/socket handler that checks the sender and the chat.
- The inbox preview: `listChats` in `chat.controller.js` and `applyMessage` in `useChatInbox.ts`.
