# Vercel Environment Variables

When deploying to Vercel, add these environment variables in the Vercel dashboard:

## Frontend Environment Variables

### For Client (React/Vite)

**In Vercel Dashboard → Project Settings → Environment Variables:**

```
VITE_API_URL=https://your-backend-url.com
```

Replace `your-backend-url.com` with your actual backend URL.

### Example Values

**Development**:
```
VITE_API_URL=http://localhost:5050
```

**Production** (if hosting backend elsewhere):
```
VITE_API_URL=https://vedaz-api.railway.app
```

---

## Backend Environment Variables

If you're deploying the backend separately (to Railway, Render, etc.):

### MongoDB
```
MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/vedaz-chat
```

### JWT Secret (at least 32 characters)
```
JWT_SECRET=your-secret-key-at-least-32-characters-long-here
```

### Node Environment
```
NODE_ENV=production
```

---

## How to Add to Vercel

1. Go to your Vercel project: https://vercel.com/dashboard
2. Click on your project: `evaluation-main`
3. Go to **Settings** → **Environment Variables**
4. Add each variable:
   - **Name**: `VITE_API_URL`
   - **Value**: `https://your-backend-url`
5. Click **Save**
6. Vercel will automatically redeploy

---

## Backend Deployment Options

Since this is a monorepo, you have two options:

### Option 1: Deploy Backend to Railway (Easiest)
```
1. Go to https://railway.app
2. Create new project
3. Connect same GitHub repo
4. Configure server folder
5. Add MongoDB plugin
6. Railway provides backend URL
7. Add that URL as VITE_API_URL in Vercel
```

### Option 2: Use Existing Backend
If you already have a backend running:
```
Just add its URL as VITE_API_URL
Example: https://vedaz-api-production.com
```

### Option 3: Mock Backend for Testing
For testing purposes only:
```
VITE_API_URL=https://api.example.com
(This won't work without real backend)
```

---

## Vercel Configuration File

The `vercel.json` in the root handles:
- Build command for Vite
- Output directory pointing to `client/dist`
- SPA rewrites (send all routes to index.html)
- Asset caching headers
- Environment variable references

---

## Deployment Steps Summary

1. **Push to GitHub** ✅ (Already done)
2. **Connect to Vercel**:
   - Go to https://vercel.com/new
   - Import GitHub repo
   - Vercel auto-detects vercel.json ✅
3. **Add Environment Variables**:
   - VITE_API_URL (your backend URL)
4. **Deploy** (Automatic)
5. **Test on Vercel URL**

---

## Troubleshooting

### "Cannot find module" error
- Make sure vercel.json has correct `outputDirectory`
- Current config: `client/dist` ✅

### "API endpoint not found"
- Check VITE_API_URL is set correctly
- Verify backend is running and accessible
- Check CORS is enabled on backend

### "Build failed"
- Run locally: `npm run build` to verify it works
- Check all dependencies are in package.json
- Vercel logs show detailed error

### Blank page after deploy
- Check browser console (F12) for errors
- Usually means API_URL is wrong or backend unreachable
- Verify .vercelignore isn't excluding required files

---

## Quick Reference

**Vercel Dashboard**: https://vercel.com/dashboard

**Project URL** (after deploy): https://evaluation-main-xxxxx.vercel.app

**Build Configuration**: ✅ vercel.json

**Ignore Configuration**: ✅ .vercelignore

**Environment Setup**: This file (VERCEL_ENV.md)

---

## Production Deployment Checklist

- [ ] Code pushed to `feature/A1-load-older-messages` ✅
- [ ] GitHub fork is public
- [ ] vercel.json exists and configured ✅
- [ ] .vercelignore exists ✅
- [ ] Backend deployed (Railway/Render/other)
- [ ] Backend URL known
- [ ] VITE_API_URL added to Vercel env vars
- [ ] Project imported in Vercel
- [ ] Deploy successful
- [ ] Test on Vercel URL
- [ ] Demo video recorded
- [ ] Ready to submit

---

## Notes

- Vercel auto-deploys on every push to `feature/A1-load-older-messages`
- Each commit creates new preview deployment
- Production deployment from main branch (after PR merge)
- Build takes ~2-3 minutes
- Preview URL provided immediately
- DNS can be added after initial deploy

For more info: https://vercel.com/docs
