# Environment Variables Setup Guide

**Goal**: Setup credentials safely without committing to GitHub

---

## 🔐 File Structure

```
✅ SAFE TO COMMIT TO GITHUB:
  - .env.example (placeholder values)
  - client/.env.example (placeholder values)
  - RAILWAY_ENV_TEMPLATE.md (reference)
  - This file

❌ NEVER COMMIT TO GITHUB:
  - server/.env (has real credentials)
  - client/.env.local (has real credentials)
  - Any file with actual passwords
```

---

## 📋 Backend Setup (server/.env)

### Step 1: Create Local .env File

```bash
cd server
cp .env.example .env
```

### Step 2: Edit server/.env

Open `server/.env` and fill in:

```env
PORT=5050

MONGO_URI=mongodb+srv://aayushpandey00009_db_user:[YOUR-NEW-PASSWORD]@cluster0.2xdbigf.mongodb.net/vedaz-chat

JWT_SECRET=your-secret-key-at-least-32-characters-long

JWT_EXPIRES_IN=7d

CLIENT_ORIGIN=http://localhost:5173,https://evaluation-main.vercel.app
```

**Where to get values:**
- `MONGO_URI`: From MongoDB Atlas (with YOUR actual password)
- `JWT_SECRET`: Generate random string (32+ chars)
- `CLIENT_ORIGIN`: localhost for dev, vercel URL for prod

### Step 3: Keep Local Only

```bash
# This file is already in .gitignore
# It won't be pushed to GitHub ✅
git status
# server/.env should NOT appear
```

---

## 🌐 Frontend Setup (client/.env.local)

### Step 1: Create Local .env File

```bash
cd client
cp .env.example .env.local
```

### Step 2: Edit client/.env.local

```env
VITE_API_URL=http://localhost:5050
```

**After Railway deployment, change to:**
```env
VITE_API_URL=https://vedaz-api-production-xxxx.up.railway.app
```

### Step 3: Keep Local Only

```bash
# This file is already in .gitignore
# It won't be pushed to GitHub ✅
git status
# client/.env.local should NOT appear
```

---

## 🚀 For Deployment

### Railway Dashboard (Backend)

1. Go to: https://railway.app/dashboard
2. Select your project
3. Click "Variables" tab
4. Add variables (refer to RAILWAY_ENV_TEMPLATE.md):

```
MONGO_URI = mongodb+srv://aayushpandey00009_db_user:[NEW-PASSWORD]@cluster0.2xdbigf.mongodb.net/vedaz-chat
JWT_SECRET = your-random-32-char-string
JWT_EXPIRES_IN = 7d
CLIENT_ORIGIN = https://evaluation-main.vercel.app
```

**Don't put in GitHub** - Add directly in Railway dashboard ✅

---

### Vercel Dashboard (Frontend)

1. Go to: https://vercel.com/dashboard
2. Select `evaluation-main` project
3. Settings → Environment Variables
4. Add:

```
VITE_API_URL = https://vedaz-api-production-xxxx.up.railway.app
```

**Don't put in GitHub** - Add directly in Vercel dashboard ✅

---

## ✅ Local Development

### Run Backend

```bash
npm run dev:memory
# Uses in-memory MongoDB (dev only)
```

or

```bash
npm run dev
# Uses MongoDB from server/.env
```

### Run Frontend

```bash
npm run dev -w client
# Uses VITE_API_URL from client/.env.local
```

---

## 🔒 Security Checklist

### Before Committing:

- [ ] `server/.env` NOT in git (check .gitignore)
- [ ] `client/.env.local` NOT in git (check .gitignore)
- [ ] `.env.example` files have ONLY placeholder values
- [ ] No real credentials in any committed file
- [ ] MongoDB password rotated (old one invalid)
- [ ] JWT_SECRET is random 32+ chars

### Before Deployment:

- [ ] Railway variables configured
- [ ] Vercel variables configured
- [ ] MONGO_URI has new password
- [ ] CLIENT_ORIGIN set correctly
- [ ] VITE_API_URL points to Railway URL

---

## 📂 File Reference

| File | Location | Commits to GitHub? | Contains |
|------|----------|------------------|----------|
| `.env.example` | `server/` | ✅ YES | Placeholder values only |
| `.env` | `server/` | ❌ NO | Real credentials (ignored by git) |
| `.env.example` | `client/` | ✅ YES | Placeholder values only |
| `.env.local` | `client/` | ❌ NO | Real credentials (ignored by git) |
| `.gitignore` | root | ✅ YES | Lists files to ignore |

---

## 🔧 If You Need to Change Values

### Local Change:

```bash
# Edit the local file (won't be committed)
# server/.env or client/.env.local
nano server/.env
# Make changes, save
# Git will ignore it ✅
```

### Production Change:

```bash
# Go to dashboard (Railway or Vercel)
# Change variable directly
# Platform auto-redeploys ✅
```

---

## 🎯 Workflow

1. **Development**
   ```
   git clone repo
   cp server/.env.example server/.env
   Edit server/.env with YOUR credentials
   cp client/.env.example client/.env.local
   Edit client/.env.local
   npm run dev:memory
   ```

2. **Deployment**
   ```
   Deploy to Railway
   Add variables in Railway dashboard
   Get backend URL
   Add VITE_API_URL to Vercel
   Test on live URL
   ```

3. **Updates**
   ```
   Change .env.example if defaults change
   Commit to GitHub ✅
   
   Change actual .env files locally
   Don't commit ❌
   
   Change Railway/Vercel variables in dashboards
   Platforms auto-redeploy ✅
   ```

---

## ❓ Common Questions

**Q: Can I commit .env to GitHub?**
A: NO! It has passwords. Use .env.example instead.

**Q: Why .env.example?**
A: It has placeholder values. Developers copy it and fill in their own values.

**Q: What if I commit .env by mistake?**
A: Rotate all passwords immediately! They're now public.

**Q: Where do I put secrets?**
A: Local .env (not committed) OR platform dashboards (Railway, Vercel).

**Q: Can someone see my .env.local?**
A: Only if they have file access to your computer. Git won't push it.

---

## ✨ Summary

```
✅ .env.example - Reference (safe to commit)
✅ .gitignore - Protects .env files
✅ server/.env - Local only (passwords here)
✅ client/.env.local - Local only (API URL here)
✅ Railway dashboard - Production secrets
✅ Vercel dashboard - Frontend config

❌ Never commit: .env, .env.local, or any files with passwords
❌ Never share: MongoDB URI, JWT_SECRET, passwords
❌ Never hardcode: Credentials in code
```

---

## 🚀 Ready to Deploy?

1. Create local .env files (from .env.example)
2. Fill in YOUR actual values
3. Keep local only (won't be committed)
4. Test locally
5. Deploy to Railway with same values
6. Add URL to Vercel
7. Test live
8. Done! ✅
