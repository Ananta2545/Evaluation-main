# Testing older-message pagination

The Asha–Ben demo chat is seeded with 500 messages so you can test loading history beyond the latest page.

## Run the demo

From the repository root, run:

```bash
npm run dev:memory
```

Open <http://localhost:5173> and sign in as `asha@example.com` with password `password123`. Open the chat with Ben.
The in-memory database is discarded when the server stops.

## Verify the feature

The chat initially loads the latest 50 messages. Scroll to the top to request the previous page; continue scrolling up
until the first message appears. The scroll position should remain anchored while the older messages are inserted.
The spinner appears only while an older page is being fetched; it is not shown just because the chat was opened.

For a closer check, open browser DevTools and filter the Network panel for `/messages/`. Confirm that:

- The initial request returns 50 messages.
- Each older-page request includes a `before` message ID and returns up to 50 earlier messages.
- The final older-page response has `hasMore: false`, after which no more pages are requested.
- The UI shows a spinner while an older page is loading, and there are no duplicate messages.

The persistent-database seed command (`npm run seed`) also tops up the Asha–Ben chat to 500 messages without adding
duplicates on repeated runs. It requires the MongoDB configured in `server/.env`.
