# A1 Deployment Guide

## Deadline: December 17, 2026

## Branch Information
- **Branch Name**: `feature/A1-load-older-messages`
- **GitHub URL**: https://github.com/Aayush-2910/Evaluation-main/tree/feature/A1-load-older-messages
- **Commit**: Load older messages on scroll-to-top with pagination support

## Implementation Summary

### What Was Built
Assignment A1: Load older messages when scrolling to the top of a conversation.

**Key Features**:
- Auto-load previous message page when scrolling to top (< 100px)
- Loading spinner shows during fetch
- "No older messages" indicator when reaching the oldest message
- Full pagination support: chat with 500+ messages readable from start to finish
- No duplicate messages when merging pages
- Scroll position preserved during loads

### Files Modified
1. `client/src/hooks/useConversation.ts`
   - Added `loadOlder()` function for fetching previous page
   - Added `loadingOlder` and `hasMore` state
   - Return updated hook values

2. `client/src/components/ConversationView.tsx`
   - Added `handleScroll()` function to detect scroll-to-top
   - Integrated loading spinner display
   - Added "No older messages" message

## Deployment Steps

### Option 1: Deploy to Vercel (Recommended)

#### Prerequisites
- Vercel account (free tier works)
- GitHub fork/clone of this repo already pushed

#### Steps
1. **Connect to Vercel**
   - Go to https://vercel.com
   - Sign in with GitHub
   - Click "New Project"
   - Select `Aayush-2910/Evaluation-main` repository

2. **Configure Project**
   - Framework: **Vite (React)**
   - Root Directory: `./client` (for frontend)
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variables: (Leave as-is for now, or add if needed)

3. **Deploy Backend (Separate)**
   - Backend needs a MongoDB instance
   - Options:
     a. Use MongoDB Atlas (free tier 512MB)
     b. Deploy separately to Railway/Render
     c. Use existing backend if available

4. **Connect Backend to Frontend**
   - In `client/.env.production`, set:
     ```
     VITE_API_URL=https://your-backend-url.com
     ```

5. **Deploy**
   - Vercel automatically deploys on push
   - Preview URL: https://evaluation-main.vercel.app (example)

### Option 2: Deploy to Railway.app (Full Stack)

Railway handles both frontend and backend easily.

1. Go to https://railway.app
2. Create new project
3. Connect GitHub repo
4. Add MongoDB plugin
5. Deploy

### Option 3: Local Testing + Manual Upload

For quick testing without full deployment:

```bash
# Build the client
cd client
npm run build

# Output is in dist/ - can be served by any static host
# (Netlify, Vercel, Firebase Hosting, AWS S3, etc.)
```

## Testing Before Deployment

```bash
# 1. Full test suite (all 12 tests must pass)
npm test

# 2. TypeScript check (must have 0 errors)
npm run typecheck

# 3. Build verification (should succeed)
npm run build

# 4. Dev server test (manual verification)
npm run dev:memory
# Then visit http://localhost:5173
# - Login as asha@example.com (password: password123)
# - Chat with ben@example.com
# - Scroll to top and verify older messages load
```

## Production Environment Variables

For production deployment, you'll need:

```env
# Backend
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/vedaz-chat
JWT_SECRET=your-secret-key-here-min-32-chars
NODE_ENV=production

# Frontend (if deploying separately)
VITE_API_URL=https://backend-domain.com
```

## Testing the Deployment

### Manual Testing Checklist
- [ ] Sign up works
- [ ] Login works
- [ ] Can start a new chat with another user
- [ ] Can send and receive messages live
- [ ] Scroll to top loads older messages (this is A1)
- [ ] No duplicate messages after loading
- [ ] Loading spinner appears during load
- [ ] "No older messages" shows at the end
- [ ] Other features still work (attachments, voice notes, etc.)

### Two-User Test
1. Deploy the app
2. Open in two browsers (incognito/private windows)
3. Login as `asha@example.com` and `ben@example.com` (password: `password123`)
4. Send messages between them
5. Scroll to top in one browser - verify older messages appear
6. Confirm both users see the same messages in real-time

## Troubleshooting

### "Cannot load older messages"
- Check browser console (F12) for errors
- Verify backend API endpoint is correct
- Check MongoDB connection is working

### "Infinite load spinner"
- May indicate API error - check Network tab (F12)
- Could be very slow connection

### "Duplicate messages"
- This should not happen with the `mergeMessages` utility
- If it does, check mergeMessages logic in `client/src/utils/messages.ts`

## Post-Deployment

### Create PR on GitHub
```bash
gh pr create --title "[A1] Load older messages" --body "
Assignment A1: Load older messages on scroll-to-top.

## Changes
- Pagination support when scrolling to top of chat
- Loading spinner during fetch
- No duplicates when merging messages
- Full support for 500+ message chats

## Testing
- All 12 backend tests pass ✅
- TypeScript compilation clean ✅
- Production build succeeds ✅
- Manual testing: scroll-to-top loads messages ✅

## Deployment
Deployed to: [YOUR_VERCEL_URL]
"
```

## Demo Video Script

**Record this workflow for the demo video**:

1. **Login** (5 seconds)
   - Show login page
   - Login as asha@example.com

2. **Open Chat** (5 seconds)
   - Show chat list with Ben
   - Click to open conversation

3. **Initial Messages** (3 seconds)
   - Show current ~50 messages at the bottom
   - Narrate: "Chat shows the latest 50 messages"

4. **Scroll to Top** (10 seconds)
   - Scroll all the way to the top
   - Narrate: "As I scroll to the top, the app automatically fetches older messages"
   - Show loading spinner appearing

5. **Older Messages Load** (5 seconds)
   - Show older messages appearing above
   - Narrate: "Messages are loaded without duplicates or scroll jumping"

6. **Continue Scrolling** (5 seconds)
   - Scroll to top again
   - Show more older messages loading
   - Narrate: "Can continue scrolling to load all messages"

7. **Reach the End** (5 seconds)
   - Scroll until "No older messages" appears
   - Narrate: "Reached the beginning - no older messages to load"

8. **Reload** (5 seconds)
   - Refresh the page (F5)
   - Show messages are still there
   - Narrate: "Messages persist - loaded from MongoDB"

**Total Video Length**: ~40 seconds

## Deliverables Checklist

Before sharing with Vedaz:
- [ ] Feature branch pushed to GitHub
- [ ] All tests passing locally
- [ ] Production build working
- [ ] Deployed to Vercel (or Railway)
- [ ] Manual testing completed
- [ ] Demo video recorded (40 seconds)
- [ ] GitHub branch URL ready
- [ ] Deployed website URL ready

## URLs to Share

```
GitHub Branch: https://github.com/Aayush-2910/Evaluation-main/tree/feature/A1-load-older-messages
Deployed App: https://evaluation-main-[your-id].vercel.app
Demo Video: [upload to YouTube/Drive and share link]
```

## Notes
- This is a monorepo with client (React/Vite) and server (Node/Express)
- For Vercel: deploy client only, need separate backend hosting
- For Railway: can deploy full stack with one config
- Dev database uses in-memory MongoDB for testing
- Production needs real MongoDB Atlas instance
