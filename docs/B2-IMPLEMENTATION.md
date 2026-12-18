# B2 — Message Reactions

## Behaviour
- A message can have at most one reaction per user.
- Supported reactions: 👍, ❤️, 😂, 😮, 😢 and 🙏.
- Selecting a different emoji changes the user's reaction.
- Selecting the same emoji again removes the user's reaction.
- Reactions are stored on the message document and are returned by the existing message DTO/API.
- Only a participant in the message's chat can change a reaction.

## API
`PUT /api/messages/:messageId/reactions`

Request:
```json
{ "emoji": "👍" }
```

Response:
```json
{
  "success": true,
  "chatId": "<chat-id>",
  "messageId": "<message-id>",
  "reactions": [{ "user": "<user-id>", "emoji": "👍" }]
}
```

Unsupported emojis return HTTP 400. A missing message returns HTTP 404. A user who is not a chat participant receives HTTP 404, consistent with the existing chat-access policy.

## Realtime
After persistence, the server emits `messageReactionUpdated` to both participants' user rooms. Payload:
```json
{
  "chatId": "<chat-id>",
  "messageId": "<message-id>",
  "reactions": [{ "user": "<user-id>", "emoji": "👍" }]
}
```
The user-room approach updates all open sessions for both participants.

## UI
The conversation view displays reaction counts and the six supported reaction controls below each message. The current user's selected reaction is highlighted. Controls are ordinary buttons with accessible labels and pressed state.

## Verification
The chat-flow test suite includes coverage for live delivery, changing and toggling off a reaction, unsupported emoji validation, outsider authorization, and persistence through the messages API.

Run from the repository root:
```bash
npm install
npm test
npm run typecheck
npm run build
```
