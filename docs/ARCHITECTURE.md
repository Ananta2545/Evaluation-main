# Architecture

## Overview: Single-Instance vs. Multi-Instance Architecture

### Previous Single-Instance Architecture

Originally, Vedaz Chat ran as a single Express + Socket.IO Node.js process connected directly to MongoDB and local disk `/uploads`:

```
 Browser A ──REST──┐                       ┌── MongoDB (users, chats, messages)
 Browser A ─socket─┤                       │
                   ├── Express + Socket.IO ┤
 Browser B ─socket─┤     (single node)     └── /uploads (attachment files on disk)
 Browser B ──REST──┘
```

In single-instance mode, Socket.IO kept room memberships (`user:<id>`) and presence (`io.sockets.adapter.rooms`) strictly in process memory. That prevented scaling out beyond one Node.js process because events emitted on Server A could not reach sockets on Server B, and local room counts missed connections on other servers.

### Current Multi-Instance Architecture (D2)

Vedaz Chat now scales horizontally behind an Nginx reverse proxy with two independent Node.js application instances (`server-a` on port `5051` and `server-b` on port `5052`) backed by shared MongoDB, Redis, and a shared uploads volume:

```
                   ┌───────────────────────────────┐
Browser A / B ────►│  Nginx Reverse Proxy (:8080)  │  (ip_hash session affinity + WS upgrade)
                   └───────┬───────────────┬───────┘
                           │               │
             ┌─────────────▼───┐       ┌───▼─────────────┐
             │  Node Server A  │       │  Node Server B  │
             │  (PORT=5051)    │       │  (PORT=5052)    │
             │  Express + IO   │       │  Express + IO   │
             └────┬───┬────┬───┘       └───┬────┬───┬────┘
                  │   │    │               │    │   │
                  │   │    └───────┬───────┘    │   │
                  │   │            ▼            │   │
                  │   │   ┌─────────────────┐   │   │
                  │   │   │  Redis (6379)   │◄──┘   │   (internal only; pub/sub + fetchSockets)
                  │   │   └─────────────────┘       │
                  │   └────────────┬────────────────┘
                  │                ▼
                  │       ┌─────────────────┐
                  │       │ MongoDB (27017) │           (persistent source of truth)
                  │       └─────────────────┘
                  │                ▲
                  └────────────────┴──► Shared `/app/server/uploads` volume
```

- **REST** (`/api`) handles authentication, user search, chat creation/listing, message pagination, read updates, and file uploads.
- **Socket.IO** (`/socket.io`) handles real-time message delivery, delivery/read receipts, typing indicators, and online presence.
- **MongoDB** remains the persistent source of truth for users, chats, and messages.
- **Redis** coordinates cross-instance Socket.IO room broadcasts and cluster-wide socket queries.

## Redis Adapter Responsibilities

`server/src/config/redis.js` and `server/src/socket/index.js` integrate `@socket.io/redis-adapter` with the official `redis` (`node-redis` v4) client:

1. **Dedicated Pub/Sub Clients:** `createRedisClients` creates a `pubClient` and a duplicated `subClient = pubClient.duplicate()`, attaches `error`, `reconnecting`, `ready`, and `end` listeners, and connects both **before** `server.listen()` starts accepting traffic.
2. **Adapter Attachment:** `io.adapter(createAdapter(pubClient, subClient))` enables cross-process room broadcasts (`io.to(userRoom(id)).emit(...)`) and cluster socket inspection (`io.in(...).fetchSockets()`).
3. **Startup & Runtime Failure Honesty:**
   - If Redis is unreachable on startup (`startupMaxRetries` exceeded), the server refuses to start rather than silently degrading to a local-only in-memory adapter.
   - At runtime, `assertRedisReady()` in `server/src/socket/realtime.js` checks `pubClient.isReady && subClient.isReady`. If Redis is disconnected, `emitToUser`, `isOnline`, `fetchUserSockets`, and `getOnlineUserIds` throw `RedisUnavailableError` (HTTP `503` on REST endpoints; `{ ok: false }` ack on socket `newMessage`) instead of pretending local-only state is cluster-wide.
   - `/api/health` returns HTTP `200 { ok: true }` only when both MongoDB and Redis are connected, and HTTP `503 { ok: false }` otherwise.
4. **Graceful Shutdown:** `io.shutdown()` closes underlying Engine.IO transports (`socket.conn.close()`, allowing clients to auto-reconnect to healthy nodes), waits for in-flight disconnect presence cleanups while the adapter is still active, closes Socket.IO/HTTP, quits/disconnects Redis clients cleanly, and disconnects MongoDB.

## Distributed Presence Implementation

`server/src/socket/realtime.js` and `server/src/socket/index.js` replace local `io.sockets.adapter.rooms` checks with Redis-backed cluster queries:

- Every authenticated socket joins `user:<userId>` synchronously upon connection (using `socket.data.userId` from JWT verification).
- **`isOnline(userId)`** is `async` and queries `await io.in(userRoom(userId)).fetchSockets()` across all Node instances.
- **`getOnlineUserIds(userIds)`** batches partner presence checks into a single cluster-wide `io.in(rooms).fetchSockets()` call (used by `GET /api/chats` in `server/src/controllers/chat.controller.js` and the initial `onlineUsers` event on socket connection).
- **Multi-device / Multi-tab handling:**
  - On connect, `isInitialDistributedConnection` checks active sockets across all instances (and elects a single deterministic socket if multiple tabs connect simultaneously) before emitting `isOnline { userId, online: true }` to chat partners.
  - On disconnect, `await isOnline(me)` verifies across **all** server instances whether any other socket remains active for that user. Only when the final socket across the entire cluster disconnects does the server update `User.lastSeenAt` and emit `isOnline { userId, online: false }`.
- **Offline message delivery catch-up:** Connect-time delivery catch-up (`advanceStatus(..., { before: connectedAt })`) is scoped to messages created before the socket connected so it never races with live messages arriving right after connection.

## Reverse Proxy (Nginx) & Docker Compose Services

### Nginx (`nginx/nginx.conf`, `nginx/Dockerfile`)

- Builds the React client (`client/dist`) and serves static SPA assets at `/`.
- Defines `upstream chat_backend` pointing to `server-a:5051` and `server-b:5052` with `ip_hash;` so Socket.IO HTTP long-polling handshakes maintain session affinity with the same backend instance before upgrading to WebSocket.
- Forwards WebSocket upgrade headers (`Upgrade $http_upgrade`, `Connection $connection_upgrade`, `proxy_http_version 1.1`) and proxy headers (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`) on `/socket.io/`, `/api/`, and `/uploads/`.
- Sets `client_max_body_size 128m` for attachment uploads and Express `app.set('trust proxy', env.trustProxy)` so `express-rate-limit` inspects the forwarded client IP.

### Docker Compose (`docker-compose.yml`)

| Service | Image / Build | Internal Port | Public Port | Role & Dependencies |
| --- | --- | --- | --- | --- |
| `mongo` | `mongo:7` | `27017` | None (internal) | Persistent MongoDB store (`mongo-data` volume), healthcheck via `mongosh` |
| `redis` | `redis:7-alpine` | `6379` | None (internal) | Internal Redis pub/sub broker (`redis-data` volume), healthcheck via `redis-cli ping` |
| `server-a` | `server/Dockerfile` | `5051` | None (internal) | Node.js API + Socket.IO instance A, waits for healthy `mongo` and `redis`, shares `uploads-data` |
| `server-b` | `server/Dockerfile` | `5052` | None (internal) | Node.js API + Socket.IO instance B, waits for healthy `mongo` and `redis`, shares `uploads-data` |
| `nginx` | `nginx/Dockerfile` | `80` | `${NGINX_PORT:-8080}:80` | Public entry point, static client + reverse proxy, waits for healthy `server-a` and `server-b` |

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `5050` (`5051` / `5052` in Compose) | HTTP & Socket.IO listening port |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/vedaz-chat` | MongoDB connection URI |
| `REDIS_URL` | `redis://127.0.0.1:6379` | Redis connection URI for Socket.IO adapter |
| `JWT_SECRET` | Dev fallback in non-prod; **required** in `production` | Secret key for signing/verifying JWTs (override in production) |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration duration |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Comma-separated allowed CORS origins |
| `TRUST_PROXY` | `1` | Express `trust proxy` hop count behind Nginx |
| `NGINX_PORT` | `8080` | Host port mapped to Nginx port `80` in Docker Compose |

## Setup & Running

### Reproducible Multi-Instance Environment (Docker Compose)

```bash
docker compose up --build
```

Once healthy, open <http://localhost:8080>. (Optionally override `JWT_SECRET` in your shell or a local `.env` before running.)

To seed demo accounts (`asha@example.com`, `ben@example.com`, etc., password `password123`) inside the Compose environment:

```bash
docker compose exec server-a npm run seed
```

### Local Development (Without Docker)

- **Zero-install memory mode** (starts in-memory MongoDB + Redis, seeds demo users, runs Vite + server):
  ```bash
  npm install
  npm run dev:memory
  ```
- **Manual multi-instance mode** (with local MongoDB and Redis running):
  ```bash
  PORT=5051 MONGO_URI=mongodb://127.0.0.1:27017/vedaz-chat REDIS_URL=redis://127.0.0.1:6379 npm run start -w server
  PORT=5052 MONGO_URI=mongodb://127.0.0.1:27017/vedaz-chat REDIS_URL=redis://127.0.0.1:6379 npm run start -w server
  ```

## Testing Instructions

Run all server unit/integration tests, client TypeScript checks, and production build:

```bash
npm test
npm run typecheck
npm run build
```

- `server/tests/chat-flow.test.js` runs the end-to-end API, auth, messaging, attachments, and socket regression suite with the Redis adapter enabled.
- `server/tests/multi-instance.test.js` spawns **independent Node.js child processes** (`server-a`, `server-b`) communicating via real MongoDB and Redis to verify:
  - Cross-instance messaging, persistence, typing indicators, and delivery/read receipts.
  - Multi-instance distributed presence (two connections across two servers, partial disconnect, final disconnect, reconnect).
  - Server restart + client auto-reconnection, abrupt crash (`SIGKILL`) stale-node resilience, stale client heartbeat expiration, and Redis outage failure/recovery.
- **Windows 10 note:** `mongodb-memory-server@12.0.0` defaults to MongoDB 8.3.x, whose binary exits with `3221225785` (`0xC0000139`) on some Windows 10 builds. Set `MONGOMS_VERSION=7.0.14` before running `npm test` on Windows 10:
  ```powershell
  $env:MONGOMS_VERSION="7.0.14"; npm test
  ```

## Known Limitations & Failure Behaviour

- **Redis outage:** While Redis is unreachable, cross-instance broadcasts (`emitToUser`) and distributed presence queries (`isOnline`, `getOnlineUserIds`) intentionally fail with `RedisUnavailableError` (`503` on REST, `{ ok: false }` ack on `newMessage`, `/api/health` returning `503`) rather than silently serving stale local-only state. Clients recover automatically once Redis reconnects.
- **Abrupt node crash (`SIGKILL`):** If a server process crashes abruptly without sending disconnect events, Redis immediately drops its `subClient` from `PUBSUB NUMSUB` so surviving instances never hang on `fetchSockets()`, and affected clients reconnect to a healthy node via Socket.IO retry. However, any `isOnline: false` notification for a lone user on a hard-crashed node is not emitted (the partner's next REST load or the user's reconnect restores truth).
- **Sticky polling via `ip_hash`:** Open-source Nginx uses client IP hashing (`ip_hash`) for HTTP long-polling affinity; behind a shared corporate NAT, all users sharing one public IP will map to the same backend instance for polling, though WebSocket connections and distributed cross-instance routing still operate across instances when clients arrive on different IPs.
- **Shared uploads:** Multi-instance attachment serving assumes a shared filesystem/volume (`uploads-data` in Docker Compose); scaling across multiple physical hosts would require object storage (e.g., S3).

## Data Model

| Model | Fields |
| --- | --- |
| User | name, email, passwordHash, avatarUrl, about, lastSeenAt |
| Chat | participants[2], pairKey (unique "idA:idB", so a pair has one chat), lastActivityAt |
| Message | chat, sender, content (max 4000), attachments[], type (`text`), status (`sent` / `delivered` / `read`) |

## Sending a Message

```
sender app                              server A / B                            receiver app
 1. makes id, shows message "sending"
 2. emit newMessage {chatId,message,_id} ─►
                                          checks sender is in the chat
                                          saves Message (same _id), bumps chat.lastActivityAt
                      ◄─ messageSent ─────  to the sender's apps (via Redis)
                                          ──── newMessageReceived (via Redis) ──►  shows it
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

## Socket Events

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
| `GET /api/health` | health check (`200 { ok: true }` if MongoDB & Redis ready, else `503 { ok: false }`) |
| `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | accounts |
| `GET /users?search=` | people to chat with |
| `GET /chats` | my chats with `lastMessage` and `unreadCount` |
| `POST /chats {userId}` | open (or create) the chat with someone |
| `GET /chats/:chatId` | one chat |
| `GET /messages/:chatId?limit&before` | a page of messages, oldest first. `before` = id of the oldest you have. Returns `hasMore` |
| `PUT /messages/read/:chatId` | mark everything from the other person as read |
| `POST /messages/attachments` | multipart: `chatId`, `id?`, `content?`, `files[]` |

All routes except health/register/login need `Authorization: Bearer <token>`. Sockets send the token in `auth.token`.

## Client

- `useChatInbox(openChatId)` owns the chat list (React Query cache key `['chats']`) and updates it from socket events, so the list
  and the badges stay right without refetching. It also sends `message_delivered` / `messages_read`.
- `useConversation(chatId)` owns the messages of the open chat: loading, sending, retry, ticks, typing.
- The page (`ChatsPage`) shows the list and the open chat side by side on desktop and one at a time on a phone.

## Where to Hook In

- New message kinds: `Message.type` enum, `messageDto.js`, `MessageBubble.tsx`.
- Anything that changes a message after sending (edit, delete, react): a new socket event to the other person, plus REST/socket handler that checks the sender and the chat.
- The inbox preview: `listChats` in `chat.controller.js` and `applyMessage` in `useChatInbox.ts`.
