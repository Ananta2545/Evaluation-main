**Assignment ID and title:** B5. Search inside a chat

**Your name, email, GitHub and resume link:**
- Name: Siddana gowda
- Email: siddupolicepatil025@gmail.com
- GitHub: https://github.com/Siddanagowda
- Resume: https://drive.google.com/file/d/1mTlxcghoNbrW4F3a2rpipHOL6-WZA87w/view?usp=drive_link

**Your approach (a few lines):**
- Add a chat-scoped compound text index on `Message` (`server/src/models/message.model.js`) and a paginated `GET /api/messages/:chatId/search` endpoint (`server/src/controllers/message.controller.js`, `server/src/routes/index.js`), plus `around`/`after` cursors on `GET /api/messages/:chatId` for jumping to unloaded messages.
- Add a header search bar, match counter, step controls, and highlighting in `ConversationView.tsx`, `LinkifiedText.tsx`, `useChatSearch.ts`, and `useConversation.ts`.
- Add integration tests in `server/tests/search-messages.test.js` and document the new endpoint/cursors in `docs/ARCHITECTURE.md`.

I have read [docs/HIRING.md](../docs/HIRING.md): my 24 hours start when a maintainer comments "Assigned".
- [x] I understand the deadline, scoring and rules
