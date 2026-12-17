# Scaling (D2)

This app supports running multiple server instances behind a load balancer using the Socket.IO Redis adapter.

## How it works
- Set `REDIS_URL` (e.g. `redis://127.0.0.1:6379`).
- When `REDIS_URL` is set, the server connects the Socket.IO Redis adapter (`@socket.io/redis-adapter` + `redis`).
- Socket rooms (`user:<id>`) are shared across instances, so messages/ticks/typing are delivered even when users are connected to different server instances.
- Presence (`isOnline`) uses Socket.IO adapter rooms, which are synchronized by the Redis adapter.

## Run with docker compose (local)
1. Start MongoDB + Redis:
   ```bash
   docker compose up -d
   ```
2. Install deps:
   ```bash
   npm install
   ```
3. Start two server instances (different ports), both pointing to the same Mongo/Redis:
   ```bash
   # terminal 1
   PORT=5050 REDIS_URL=redis://127.0.0.1:6379 MONGO_URI=mongodb://127.0.0.1:27017/vedaz-chat CLIENT_ORIGIN=http://localhost:5173 JWT_SECRET=dev-secret npm run dev -w server

   # terminal 2
   PORT=5051 REDIS_URL=redis://127.0.0.1:6379 MONGO_URI=mongodb://127.0.0.1:27017/vedaz-chat CLIENT_ORIGIN=http://localhost:5173 JWT_SECRET=dev-secret npm run dev -w server
   ```
4. Put a load balancer/proxy in front (nginx/HAProxy/Caddy) that supports WebSockets/sticky-less Socket.IO polling+ws. Point clients to the proxy.
5. Open two browser sessions; connect one through instance A and one through B (or via proxy) and verify messages deliver across instances.

## Notes
- Rate limiting (D4) is in-process; for production use a shared store (Redis) for limits too.
- Ensure `JWT_SECRET` is the same across instances.
