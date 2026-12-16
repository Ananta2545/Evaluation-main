# Railway Environment Variables Template

**Purpose**: Use this to know what variables to add to Railway dashboard (never commit credentials to GitHub!)

---

## 🚀 For Railway Dashboard

When deploying to Railway, add these variables in Railway's environment variables section:

### Variables to Add:

```
MONGO_URI=mongodb+srv://aayushpandey00009_db_user:<YOUR-NEW-PASSWORD>@cluster0.2xdbigf.mongodb.net/vedaz-chat
```

**Where to get this:**
1. Go to MongoDB Atlas: https://cloud.mongodb.com
2. Clusters → Cluster0 → Connect
3. Connect your application
4. Copy the connection string
5. Replace `<YOUR-NEW-PASSWORD>` with your actual new password
6. Add database name: `/vedaz-chat`

---

```
JWT_SECRET=your-secret-key-at-least-32-characters-long
```

**Generate a secure JWT_SECRET:**
- Use a random 32+ character string
- Or run: `openssl rand -base64 32`
- Keep it secret!

---

```
JWT_EXPIRES_IN=7d
```

**Leave as is** - tokens expire in 7 days

---

```
CLIENT_ORIGIN=https://evaluation-main.vercel.app
```

**This is your Vercel URL:**
- Replace `evaluation-main` with your actual Vercel project URL
- Format: `https://[your-project-name].vercel.app`

---

## ✅ Steps in Railway Dashboard:

1. Go to: https://railway.app/dashboard
2. Click your project (after deployment)
3. Click "Variables" tab
4. Add each variable above
5. Click "Save"
6. Railway auto-redeploys

---

## 🔒 Security Notes:

- ✅ `.env.example` - Use this as reference (safe to commit)
- ❌ `.env` - NEVER commit (has real passwords)
- ✅ `server/.env` - Local only (in .gitignore)
- ✅ Railway dashboard - Add variables here
- ✅ Vercel dashboard - Add VITE_API_URL there

---

## 📋 What NOT to Do:

```
❌ Don't commit .env to GitHub
❌ Don't put real passwords in code
❌ Don't share MongoDB URI in messages
❌ Don't hardcode secrets anywhere
```

---

## ✅ What TO Do:

```
✅ Use .env.example as reference (placeholder values)
✅ Create local .env with real values (not committed)
✅ Add variables to Railway dashboard
✅ Add variables to Vercel dashboard
✅ Rotate passwords regularly
```

---

## 🎯 Once Set Up:

After adding variables to Railway:
1. Railway redeploys automatically
2. Backend connects to MongoDB
3. Gets backend URL
4. Add URL to Vercel as VITE_API_URL
5. Test signup/login
6. Record video
7. Submit!

---

## 📌 Remember:

```
GitHub ← Sees: .env.example (safe, placeholder values)
GitHub ← Doesn't see: .env (in .gitignore)

Railway ← Has: Real MONGO_URI, JWT_SECRET, CLIENT_ORIGIN
Vercel ← Has: VITE_API_URL

Local ← Has: .env with real values (never committed)
```

**Keep credentials in dashboards, not in code!** 🔐
