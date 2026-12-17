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
| Message | chat, sender, content (max 4000), attachments[], type (`text`), status (`sent` / `delivered` / `read`), `editedAt`, `deletedFor[]`, `deletedAt`, `isDeleted`, `deletedBy` |

**Deletion (B3):** "delete for me" adds the user to `Message.deletedFor` (no time limit) and hides the message only from their
conversation; "delete for everyone" is **sender only, within 15 minutes of `createdAt`** (enforced by the server in
`messageService.js`). It clears the message, marks it deleted, and unlinks its uploaded files. Both cases show
"This message was deleted" in the chat-list preview.

**Editing (B4):** the sender can change the text **within 15 minutes of `createdAt`** (enforced in `messageService.js`,
shared with the delete-for-everyone window). `Message.editedAt` is set and the bubble shows "edited"; attachments,
reactions and the reply quote are unchanged. Both people get `messageEdited`, and the chat-list preview shows the new
text when the edited message is the last one.

**Reactions (B2):** one emoji per person per message; choosing another replaces it and choosing the active emoji again removes it. Reactions show counts under the bubble and persist on the message. A 450 ms press on a saved message opens the picker on touch, pen, or mouse; moving more than 10 px or releasing before the timer fires cancels it. Hover does not open a reaction picker. `messageReaction` sends viewer-specific updated message DTOs to both participants.

**Search inside a chat (B5):** `GET /messages/:chatId/search?q=&before=&limit=` returns matching messages newest first with
`total` and `hasMore`; `before` is the id of the last match already loaded, so the client can page further back. A
compound text index `{ chat: 1, content: 'text' }` scopes the search to one chat; queries shorter than 3 characters (or
with only punctuation) use a safely escaped regex instead. Globally deleted and "deleted for me" messages are skipped.
The client highlights matches in loaded bubbles and can jump to (and load) messages that were not in the open page.

**Voice notes (C1):** recordings use the browser's supported `MediaRecorder` format (WebM/Opus in Chrome, MP4 where Safari supports it). On touch devices, press and hold the microphone to record; releasing opens the existing preview, while sliding at least 70px up or 80px left and releasing discards the recording. If microphone permission resolves after release, its stream is stopped without creating a message. The audio bubble shows a stable decorative waveform with progress and stores its playback time in local storage by attachment URL; playback from the end resets the saved position.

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

**Offline outbox (C2):** text messages are written to IndexedDB with their client-generated id, chat id, text, reply target and enqueue order before sending. The outbox flushes messages across chats oldest-first, one acknowledgement at a time; a disconnect or failed acknowledgement leaves that message and later messages queued. Reload hydrates queued text messages as `sending`, and the outbox flushes when the socket reconnects. The server stores a client message id once, so retries after a lost acknowledgement cannot create duplicates. This outbox currently covers text messages; attachment uploads remain on the existing upload flow.

**Browser notifications (C3):** `ChatsPage` asks permission only after the user chooses Enable in an in-app prompt; a dismissed choice is remembered. With permission granted, a new message triggers a browser notification only while the tab is hidden and its chat is not the current route. Clicking the notification focuses the window and navigates to `/chats/:chatId`. The document title prefixes the total unread-message count, for example `(3) Vedaz Chat`; opening a chat clears its unread badge through the existing inbox behavior.

**Per-user chat settings (C4):** each chat stores a `settings` map keyed by participant user id, with independent `pinned`, `muted`, and `archived` booleans. `PATCH /chats/:chatId/settings` updates only the authenticated participant's supplied boolean fields after membership validation. The server emits `chatSettingsUpdated` to that user's room, syncing their devices. The client sorts pinned chats first, filters archived chats into an Archived tab, excludes muted chats from browser notifications and unread title counts, and preserves these settings on reload.

## Socket events

Client → server

| Event | Payload | Notes |
| --- | --- | --- |
| `newMessage` | `{ chatId, message, _id }` + ack `{ ok, error? }` | text only; attachments go through REST |
| `message_delivered` | `{ chatId, messageIds }` | |
| `messages_read` | `{ chatId, messageIds }` | |
| `typing` / `stopTyping` | `{ chatId }` | |
| `editMessage` | `{ chatId, messageId, content }` + ack `{ ok, message?, error? }` | sender only, within 15 minutes |
| `deleteMessage` | `{ chatId, messageId, mode: "me" \| "everyone" }` + ack `{ ok, error? }` | "everyone" sender only, within 15 minutes |
| `reactToMessage` | `{ chatId, messageId, emoji }` + ack `{ ok, message?, error? }` | set/change/remove my reaction |

Server → client

| Event | Payload | To |
| --- | --- | --- |
| `messageSent` | message DTO | the sender's apps |
| `newMessageReceived` | message DTO | the receiver's apps |
| `messages_status` | `{ chatId, messageIds, status }` | the sender's apps |
| `messageEdited` | message DTO (with `editedAt`) | both people in the chat |
| `messageDeleted` | `{ chatId, messageId, mode, preview, message? }` | only the deleter for "me"; both people for "everyone" |
| `messageReaction` | viewer-specific message DTO with updated reactions | both people in the chat |
| `chatSettingsUpdated` | `{ chatId, settings: { pinned, muted, archived } }` | the caller's user room, including their other devices |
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
| `PATCH /chats/:chatId/settings { pinned?, muted?, archived? }` | update caller-only chat settings; syncs to caller's devices |
| `GET /messages/:chatId?limit&before` | a page of messages, oldest first. `before` = id of the oldest you have. Returns `hasMore` |
| `GET /messages/:chatId/search?q&before&limit` | matching messages, newest first, with `total` / `hasMore`; `before` = last match id |
| `PUT /messages/read/:chatId` | mark everything from the other person as read |
| `POST /messages/attachments` | multipart: `chatId`, `id?`, `content?`, `files[]` |
| `PUT /messages/:messageId { content }` | edit text (sender, within 15 minutes) |
| `DELETE /messages/:messageId { mode }` | "me" (any participant) or "everyone" (sender, within 15 minutes) |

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
