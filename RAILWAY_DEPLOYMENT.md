# Railway Backend Deployment Guide

**Goal**: Deploy the Node.js backend to Railway.app so the frontend can connect

---

## ⚠️ IMPORTANT - Secrets Management

**NEVER commit credentials to GitHub!**

- MongoDB URI: Get fresh from MongoDB Atlas (don't share publicly)
- JWT_SECRET: Keep secret in Railway env vars only
- Use `server/.env` locally only (it's in .gitignore)

---

## 🚀 Deploy to Railway (5 minutes)

### Step 1: Go to Railway
```
https://railway.app
```

### Step 2: Create Account or Sign In
- Sign up with GitHub (easiest)
- Or email

### Step 3: Create New Project
```
1. Click "New Project"
2. Select "Deploy from GitHub"
3. Select: Aayush-2910/Evaluation-main
4. Click "Deploy"
```

### Step 4: Configure Environment Variables in Railway
After deployment, Railway will ask for environment variables:

```
1. Go to your Railway project
2. Click on Variables tab
3. Add these variables (get MongoDB URI fresh from MongoDB Atlas):

MONGO_URI → (Fresh URI from MongoDB Atlas - rotate password first!)
JWT_SECRET → (Use a random 32+ character string)
JWT_EXPIRES_IN → 7d
CLIENT_ORIGIN → https://evaluation-main.vercel.app
```

### Step 5: Wait for Deployment
- Railway will build and deploy
- Takes 2-3 minutes
- You'll get a URL like: `https://vedaz-api-production-xxxx.up.railway.app`

### Step 6: Test Backend
```
curl https://vedaz-api-production-xxxx.up.railway.app/api/auth/me
```

Should return error (no token) which is correct.

---

## 🔗 Get Your Backend URL

After deployment, Railway gives you a URL:

```
Example: https://vedaz-api-production.up.railway.app
```

**Save this URL** - you'll need it for Vercel.

---

## 🌐 Configure Frontend (Vercel)

### Step 1: Go to Vercel Dashboard
```
https://vercel.com/dashboard
```

### Step 2: Select Your Project
```
Click: evaluation-main
```

### Step 3: Go to Settings
```
Top navigation → Settings
```

### Step 4: Environment Variables
```
Left sidebar → Environment Variables
```

### Step 5: Add New Variable
```
Name: VITE_API_URL
Value: https://vedaz-api-production-xxxx.up.railway.app
(Replace xxxx with your actual Railway URL)

Click "Save"
```

### Step 6: Redeploy Frontend
```
Vercel automatically redeploys
Takes 2-3 minutes
```

---

## ✅ Test Everything

### After both deployments:

1. **Open Vercel URL**
   ```
   https://evaluation-main-xxxxx.vercel.app
   ```

2. **Try Sign Up**
   ```
   Name: Test User
   Email: test@example.com
   Password: password123
   ```

3. **Should work now!** ✅

4. **Or use demo account**
   ```
   Email: asha@example.com
   Password: password123
   ```

---

## 🔧 Troubleshooting

### "Build Failed on Railway"
```
Check Railway logs:
1. Go to Railway project
2. Click "Logs"
3. See what error occurred
4. Usually: missing dependency or wrong node version
```

### "Cannot POST /api/auth/register"
```
Backend not running
Check:
1. Railway deployment complete?
2. VITE_API_URL correct in Vercel?
3. Network connectivity?
```

### "MongoDB connection failed"
```
Check MONGO_URI:
1. Use fresh URI from MongoDB Atlas
2. Rotate password in MongoDB if old one was exposed
3. Is database user created in MongoDB Atlas?
4. Is IP whitelist configured?
```

### "CORS error"
```
Backend not accepting frontend requests
Check:
1. CLIENT_ORIGIN env var set correctly
2. Includes your Vercel URL
3. No typos in URL
```

---

## 📊 Deployment Timeline

| Step | Time | Status |
|------|------|--------|
| Go to Railway | 1 min | ✅ |
| Create project | 1 min | ✅ |
| Connect GitHub | 1 min | ✅ |
| Build & deploy | 2-3 min | ⏳ |
| Get backend URL | Auto | ✅ |
| Add to Vercel | 1 min | ✅ |
| Vercel redeploy | 2-3 min | ⏳ |
| Test signup | 2 min | ✅ |
| **Total** | **~12-15 min** | 🎉 |

---

## ✨ What You'll Get

After deployment:

```
✅ Backend running on Railway
✅ MongoDB connected and storing data
✅ Frontend can call backend APIs
✅ Signup/login working
✅ All features working
✅ Real-time messages working
✅ A1 scroll-to-top working perfectly
```

---

## 🎯 Next Steps

1. Rotate MongoDB password (URGENT)
2. Deploy backend to Railway
3. Add backend URL to Vercel env vars
4. Test signup works
5. Record demo video
6. Submit deliverables

---

## 📞 Quick Reference

```
Backend URL (after Railway deploy):
https://vedaz-api-production-xxxx.up.railway.app

Add to Vercel as:
VITE_API_URL=https://vedaz-api-production-xxxx.up.railway.app

Test with:
curl https://vedaz-api-production-xxxx.up.railway.app/api/auth/me
```

---

## ✅ Deployment Checklist

- [ ] MongoDB password rotated (URGENT)
- [ ] Fresh MongoDB URI obtained
- [ ] Railway account created
- [ ] Repository connected to Railway
- [ ] Build successful
- [ ] Environment variables set in Railway
- [ ] MongoDB connection working
- [ ] Backend URL obtained
- [ ] VITE_API_URL added to Vercel
- [ ] Vercel redeployed
- [ ] Signup works ✅
- [ ] Demo video recorded ✅
