# A1: Load Older Messages - Test Plan

## Feature Description
Load previous pages of messages when scrolling to the top. The API already supports pagination via the `before` parameter. This implementation adds pagination to the UI with scroll detection and loading states.

## Implementation Details

### Backend (Already Exists)
- `GET /api/messages/:chatId?limit=50&before=<messageId>`
- Returns `{messages, hasMore}`
- Uses cursor-based pagination to load messages older than the given ID
- Maintains message order: oldest first

### Frontend Changes
1. **useConversation Hook**:
   - Added `loadOlder()` function to fetch previous message page
   - Added `loadingOlder` state to show loading UI
   - Added `hasMore` state to know when we've reached the oldest message
   - Returns these in the hook's output

2. **ConversationView Component**:
   - Added `handleScroll` function to detect scroll-to-top (< 100px)
   - Triggers `loadOlder()` when user scrolls near top
   - Shows spinner while `loadingOlder` is true
   - Shows "No older messages" when `hasMore` is false

## Test Scenarios

### Scenario 1: Basic Scroll and Load
1. Open a chat with ~100 messages
2. Messages load: show latest 50
3. Scroll to the top of the conversation
4. Expect: Spinner appears, then older messages load above
5. No duplicates, no scroll jump

### Scenario 2: Multiple Loads
1. Load to top once (previous scenario)
2. Scroll to top again
3. Expect: Another batch of older messages loads
4. Continue until "No older messages" appears

### Scenario 3: Edge Cases
- **Empty chat**: No "Loading" state appears
- **< 50 messages**: First load shows all, hasMore=false, no loading on subsequent scroll
- **Exactly 50 messages**: One load, hasMore depends on if more exist
- **500+ messages**: Can paginate from newest to oldest without duplicate

### Scenario 4: Real-time Integration
1. Load older messages (scroll to top)
2. While loading, new message arrives in the chat
3. Expect: New message appears at bottom, load completes, old messages appear at top
4. No lost messages, no duplicates

### Scenario 5: Scroll Position Preservation
1. Chat has 300 messages
2. Scroll to middle of conversation (message #150)
3. Load older messages
4. Expect: User remains viewing similar content (not jumped to bottom)

## Success Criteria
- ✅ Chat with 500 messages can be scrolled from newest to oldest
- ✅ No duplicate messages when loading multiple pages
- ✅ No scroll jump after loading older messages
- ✅ Loading spinner shows while fetching
- ✅ "No older messages" appears at the end
- ✅ Works live for two users
- ✅ Survives page reload (messages persist in DB)

## Manual Testing Steps

### Setup
```bash
npm run dev:memory
# In browser:
# 1. Login as asha@example.com (password: password123)
# 2. Chat with ben@example.com
```

### Quick Test
1. Open browser dev tools console (F12)
2. Notice initial messages (latest 50)
3. Scroll all the way to the top
4. Watch for loading spinner and new messages appearing
5. Keep scrolling until "No older messages" appears
6. Reload page - messages should still be there

### Automated Verification
Run the test suite (if available):
```bash
npm test
```

## Known Limitations
- Maximum 50 messages per request (server limitation)
- Scroll position not perfectly preserved (browser behavior)
- Loading check at < 100px threshold to avoid excessive requests
- One load in flight at a time (loadingOlder prevents duplicates)
