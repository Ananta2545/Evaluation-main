# Assignment — Section B
**Candidate:** Aditya Gupta  
**Assignment level:** B (Intermediate)  
**Features implemented:** B1 · B2 · B3 · B4 · B5

---

## Features

### B1 — Reply to a Message
Hover any message → 3-dot menu → **↩ Reply**. A preview strip appears above the composer showing who you are replying to and the original text. Sending the message attaches the quoted block inside the new bubble. The original message is snapshotted at send time so if it is later deleted the quote still shows what was said.

**How to test:**
1. Hover a message → 3-dot menu → **↩ Reply**
2. The purple strip appears above the composer with the sender name and original text
3. Type a reply and send — the purple strip clears automatically
4. The sent bubble shows the quoted block at the top with a purple left border
5. User B sees the same quoted block live and after reload

---

### B2 — Message Reactions
Hover any message → 3-dot menu → **😊 React**. A picker with 6 emojis floats above the bubble. One reaction per user per message — same emoji removes it, different emoji replaces it. Both users see the change in real time and after reload.

**How to test:**
1. Hover a message → 3-dot menu → **😊 React**
2. Pick an emoji — the pill with count appears below the bubble immediately
3. Open the same chat as User B — the same pill is visible without a reload
4. Click the pill again to remove the reaction; click a different one to switch

---

### B3 — Delete a Message
Hover your own message → 3-dot menu → **🗑️ Delete**. The dialog offers two options inside the 15-minute window; only "Delete for me" after the window closes.

- **Delete for me** — removes the message only from your view  
- **Delete for everyone** — replaces the bubble on both sides with *"This message was deleted"* and removes attachments from disk

**How to test:**
1. Send a message, hover it → 3-dot menu → **🗑️ Delete**
2. Within 15 minutes: both options appear; after 15 minutes: only "Delete for me"
3. Choose "Delete for everyone" → User B's screen updates live

---

### B4 — Edit a Message
Hover your own text message → 3-dot menu → **✏️ Edit**. The option only appears within the 15-minute window. The edit dialog shows remaining time and disables Save once the window has passed. Edited messages show an *"edited"* label next to the timestamp.

**How to test:**
1. Send a message, hover it → 3-dot menu → **✏️ Edit** (only visible within 15 min)
2. The dialog opens with the text pre-filled and a countdown showing time left
3. Change the text → **Save**
4. User B sees the updated text live; both sides show the *"edited"* label

---

### B5 — Search Inside a Chat
Click the **🔍 icon** in the top-right of the conversation header. Type any word — matching bubbles get a yellow ring and matched text is highlighted inline. Step through results with the ▲ / ▼ arrows or `Enter` / `Shift+Enter`. Press `Esc` to close.

**How to test:**
1. Open any chat → click **🔍** in the header
2. Type a word that appears in the conversation
3. Matching bubbles highlight; a `2 / 5` counter appears
4. Use ▲ / ▼ to navigate; the view scrolls to each match
5. Press `Esc` or × to close and restore normal view

---

## Technical changes

### Server

#### New fields on `Message` model — `server/src/models/message.model.js`

| Field | Type | Feature |
|---|---|---|
| `replyTo` | `{ _id, content, sender }` | B1 — snapshot of the original at send time |
| `reactions` | `[{ emoji, userId }]` | B2 — one entry per user |
| `deletedForEveryone` | `Boolean` | B3 — soft delete flag |
| `editedAt` | `Date` | B4 — set on every edit |

Text index on `{ chat, content }` for B5 full-text search.

---

#### New REST endpoints — `server/src/routes/index.js`

| Method | Path | Feature | Notes |
|---|---|---|---|
| `GET` | `/api/messages/:chatId/search?q=&page=` | B5 | Registered before `/:chatId` to avoid Express routing conflict |
| `PATCH` | `/api/messages/:messageId` | B4 | Sender only, 15-min window |
| `DELETE` | `/api/messages/:messageId?forEveryone=true` | B3 | Sender only for `forEveryone=true` |
| `POST` | `/api/messages/:messageId/reaction` | B2 | Toggle — same emoji removes, different replaces |

---

#### Socket events — `server/src/socket/index.js`

**Client → Server**

| Event | Payload | Feature |
|---|---|---|
| `newMessage` | `{ chatId, message, _id, replyTo? }` | B1 — extended to accept reply snapshot |
| `editMessage` | `{ chatId, messageId, content }` | B4 |
| `deleteMessage` | `{ chatId, messageId, forEveryone }` | B3 |
| `reactToMessage` | `{ chatId, messageId, emoji }` | B2 |

**Server → Client**

| Event | Payload | Feature |
|---|---|---|
| `messageEdited` | Full message DTO | B4 — emitted to both participants |
| `messageDeleted` | `{ chatId, messageId, forEveryone, message }` | B3 — emitted to both participants |
| `messageReaction` | Full message DTO | B2 — emitted to both participants |

---

#### `messageDto.js`
All new fields (`replyTo`, `reactions`, `editedAt`, `deletedForEveryone`) are included in every message DTO. Deleted messages have `content` and `attachments` stripped server-side before the DTO is built so they never reach clients.

---

#### `messageService.js` — business rules

| Feature | Rule |
|---|---|
| **B1 createMessage** | Accepts `replyTo`; validates that the original `_id` belongs to the same chat; snapshots `content` and `sender` at save time |
| **B4 editMessage** | Sender only · 15-minute window · text-only (no attachments) · emits `messageEdited` to both sides |
| **B3 deleteMessage** | `forEveryone`: sender only, clears content + attachments + reactions, emits `messageDeleted` to both sides · `forMe`: emits only to the requesting user's socket room |
| **B2 reactToMessage** | One per user per message · same emoji toggles off · different emoji replaces · emits `messageReaction` to both sides |

---

### Client

#### `client/src/types.ts`
Fields added to the `Message` interface:

```ts
replyTo?:            { _id: string; content: string; sender: string } | null
reactions?:          { emoji: string; userId: string }[]
editedAt?:           string | null
deletedForEveryone?: boolean
```

---

#### `client/src/hooks/useConversation.ts`

- `send()` now accepts an optional `replyTo` argument and passes it in the socket payload
- Listens to `messageEdited` → updates `content` + `editedAt` in messages state
- Listens to `messageDeleted` → replaces or removes from messages state depending on `forEveryone`
- Listens to `messageReaction` → updates `reactions` on the matching message
- Exposes `editMessage(id, content)`, `deleteMessage(id, forEveryone)`, `reactToMessage(id, emoji)` — all return `Promise<void>`

---

#### `client/src/components/ConversationView.tsx`

**Dropdown menu** on every bubble (3-dot, appears on hover):
- ↩ Reply — available on all non-deleted messages
- 😊 React — hidden on deleted messages
- 📋 Copy — hidden on deleted messages
- ✏️ Edit — own text messages only, hidden after 15 minutes
- 🗑️ Delete — own messages only

**Reply (B1):**
- Purple strip above the composer shows sender name + original text preview with × to cancel
- Strip clears automatically when the message is sent
- Sent bubble shows a quoted block (purple left border, sender name, truncated original text) above the message content

**Reactions (B2):**
- Emoji picker floats above the bubble; closes on outside click
- Reaction pills below the bubble read directly from `msg.reactions` (server state) — survive reload
- Picker highlights your current reaction with a purple ring

**Delete (B3):**
- Deleted bubble renders italic grey *"This message was deleted"* with a trash icon
- "Delete for everyone" button in dialog only shown within 15-minute window

**Edit (B4):**
- Edit dialog shows remaining time (`5 minutes left to edit`) or a red warning when expired
- Save button disabled when window has passed
- *"edited"* label renders italic next to the timestamp

**Search (B5):**
- Search bar in header with match counter, prev/next arrows, `Esc` to close
- Matching bubbles get a yellow ring (thick for current, thin for others)
- Matched text highlighted inline with `<mark>` — falls back to `LinkifiedText` when search is closed

---

## Running the project

```bash
npm install
npm run dev:memory   # in-memory MongoDB, demo data pre-seeded
```

Open `http://localhost:5173`.  
Login: `asha@example.com` and `ben@example.com` in separate windows.  
Password for all demo accounts: `password123`

```bash
npm test           # server integration tests
npm run typecheck  # TypeScript check
npm run build      # production build
```

---

## Design decisions

| Decision | Reason |
|---|---|
| **Reply snapshot at send time** | The original message may be edited or deleted later; storing a snapshot means the quote always shows what was said when the reply was sent, matching WhatsApp behaviour |
| **Socket-first for edit / delete / react** | Keeps latency low; REST endpoints exist as a fallback for non-socket clients |
| **15-minute window enforced on server** | Server is the single source of truth; the client hides the UI option to give cleaner UX without relying on client-side time alone |
| **Reactions read from `msg.reactions`, not local state** | Local state doesn't survive reload and can diverge from server; `messageReaction` socket events keep the state in sync as the single source of truth |
| **`deletedForEveryone` flag instead of hard delete** | Preserves message history; content is stripped in the DTO so it never reaches other clients, but the record exists for audit purposes |
| **Text index scoped to `{ chat, content }`** | Keeps full-text search results scoped to one chat and prevents the index growing unbounded across all messages |
