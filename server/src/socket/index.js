const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { findChatFor, otherParticipant } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, isOnline } = require('./realtime');
const { createMessage, advanceStatus } = require('../services/messageService');

const MAX_LENGTH = 4000;

// D4: simple per-user sliding-window rate limits (per socket server process).
const makeLimiter = ({ limit, windowMs, minIntervalMs = 0 }) => {
	const buckets = new Map(); // userId -> { count, resetAt, lastAt, blockedUntil }
	return (userId) => {
		const now = Date.now();
		const b = buckets.get(userId) || { count: 0, resetAt: now + windowMs, lastAt: 0, blockedUntil: 0 };
		if (b.blockedUntil > now) { buckets.set(userId, b); return { ok: false, retryAfterMs: b.blockedUntil - now }; }
		if (now > b.resetAt) { b.count = 0; b.resetAt = now + windowMs; }
		if (minIntervalMs && now - b.lastAt < minIntervalMs) {
			b.blockedUntil = now + Math.min(windowMs, 2000);
			buckets.set(userId, b);
			return { ok: false, retryAfterMs: b.blockedUntil - now };
		}
		b.count += 1;
		b.lastAt = now;
		if (b.count > limit) {
			b.blockedUntil = b.resetAt;
			buckets.set(userId, b);
			return { ok: false, retryAfterMs: b.blockedUntil - now };
		}
		buckets.set(userId, b);
		return { ok: true };
	};
};
// Generous for normal users, blocks spam scripts.
const allowNewMessage = makeLimiter({ limit: 30, windowMs: 10_000, minIntervalMs: 0 });
const allowTyping = makeLimiter({ limit: 40, windowMs: 10_000, minIntervalMs: 0 });

const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	return chats.map((c) => String(c.participants.find((p) => String(p) !== String(userId))));
};

/**
 * Socket events (client -> server)
 *   newMessage { chatId, message, _id }     send a text message; `_id` is made up by the sender's app
 *   message_delivered { chatId, messageIds }  my app has these messages
 *   messages_read { chatId, messageIds }      I'm looking at these messages
 *   typing { chatId } / stopTyping { chatId }
 * Socket events (server -> client)
 *   messageSent, newMessageReceived           a message (to the sender's apps / the receiver's apps)
 *   messages_status { chatId, messageIds, status }   ticks changed (to the sender's apps)
 *   typing / stopTyping { chatId, senderId }
 *   isOnline { userId, online }, onlineUsers [ids]
 */
const setupSocket = (httpServer) => {
	const io = new Server(httpServer, {
		cors: { origin: env.clientOrigins, credentials: true },
		// A frozen app is dropped after at most ~25 s, so events stop going to dead sockets
		pingInterval: 15000,
		pingTimeout: 10000,
	});
	setIO(io);

	// D2: optional Redis adapter for multi-instance scaling.
	if (env.redisUrl) {
		(async () => {
			const { createAdapter } = require('@socket.io/redis-adapter');
			const { createClient } = require('redis');
			const pub = createClient({ url: env.redisUrl });
			const sub = pub.duplicate();
			pub.on('error', (e) => console.error('[redis] pub', e.message));
			sub.on('error', (e) => console.error('[redis] sub', e.message));
			await Promise.all([pub.connect(), sub.connect()]);
			io.adapter(createAdapter(pub, sub));
			console.log('[socket] redis adapter connected');
		})().catch((err) => console.error('[socket] redis adapter failed:', err.message));
	}

	io.use((socket, next) => {
		try {
			const payload = verifyToken(socket.handshake.auth?.token);
			socket.data.userId = String(payload.sub);
			next();
		} catch {
			next(new Error('unauthorized'));
		}
	});

	io.on('connection', (socket) => {
		const me = socket.data.userId;
		socket.join(userRoom(me));

		socket.on('newMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const limit = allowNewMessage(me);
				if (!limit.ok) return reply({ ok: false, error: 'You are sending messages too quickly. Please slow down.', retryAfterMs: limit.retryAfterMs });
				const content = String(payload.message ?? '').trim();
				const encrypted = payload.encrypted && payload.encrypted.ciphertext ? payload.encrypted : null;
				if (!content && !encrypted) return reply({ ok: false, error: 'Message is empty' });
				if (content.length > MAX_LENGTH) return reply({ ok: false, error: `Message is too long (max ${MAX_LENGTH} characters)` });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id: payload._id, content, replyTo: payload.replyTo || null, encrypted });
				reply({ ok: true });
			} catch (err) {
				console.error('[socket] newMessage failed:', err.message);
				reply({ ok: false, error: 'Could not send the message' });
			}
		});

		const statusHandler = (status) => async (payload = {}) => {
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat || !Array.isArray(payload.messageIds) || !payload.messageIds.length) return;
				await advanceStatus({ chatId: chat._id, receiverId: me, messageIds: payload.messageIds.slice(0, 500), status });
			} catch (err) {
				console.error(`[socket] ${status} failed:`, err.message);
			}
		};
		socket.on('message_delivered', statusHandler('delivered'));
		socket.on('messages_read', statusHandler('read'));

		const typingHandler = (event) => async ({ chatId } = {}) => {
			try {
				const limit = allowTyping(me);
				if (!limit.ok) return;
				const chat = await findChatFor(chatId, me);
				if (chat) emitToUser(otherParticipant(chat, me), event, { chatId: String(chat._id), senderId: me });
			} catch {
				/* typing is best effort */
			}
		};
		socket.on('typing', typingHandler('typing'));
		socket.on('stopTyping', typingHandler('stopTyping'));

		socket.on('disconnect', async () => {
			if (isOnline(me)) return; // another app of this person is still open
			try {
				const lastSeenAt = new Date();
				await User.updateOne({ _id: me }, { $set: { lastSeenAt } });
				(await partnerIdsOf(me)).forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: false, lastSeenAt }));
			} catch (err) {
				console.error('[socket] disconnect cleanup failed:', err.message);
			}
		});

		// Handlers above are registered before anything is awaited, so an event sent right after connecting is never lost
		const firstApp = io.sockets.adapter.rooms.get(userRoom(me)).size === 1;
		(async () => {
			try {
				const partners = await partnerIdsOf(me);
				// first open app of this person: tell the people they chat with
				if (firstApp) partners.forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: true, lastSeenAt: null }));
				socket.emit('onlineUsers', partners.filter(isOnline));

				// Messages that arrived while I was offline are now delivered
				const chats = await Chat.find({ participants: me }, { _id: 1 }).lean();
				for (const chat of chats) await advanceStatus({ chatId: chat._id, receiverId: me, status: 'delivered' });
			} catch (err) {
				console.error('[socket] connect setup failed:', err.message);
			}
		})();
	});

	return io;
};

module.exports = setupSocket;
