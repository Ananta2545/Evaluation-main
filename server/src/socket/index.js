const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { createRedisClients, closeRedisClients } = require('../config/redis');
const { verifyToken } = require('../utils/token');
const { findChatFor, otherParticipant } = require('../utils/chatAccess');
const {
	setIO,
	userRoom,
	emitToUser,
	fetchSocketsForUsers,
	isOnline,
} = require('./realtime');
const { createMessage, advanceStatus } = require('../services/messageService');

const MAX_LENGTH = 4000;
const SIMULTANEOUS_CONNECT_WINDOW_MS = 2000;

const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	return chats.map((c) => String(c.participants.find((p) => String(p) !== String(userId))));
};

const isInitialDistributedConnection = (socket, activeSockets) => {
	if (!activeSockets.length) return false;
	if (activeSockets.length === 1) return true;
	// If multiple tabs/devices connect simultaneously across instances, elect the lowest socket.id
	// among the concurrent burst so partners still receive an online transition exactly once.
	const now = socket.data.connectedAt;
	const allConcurrent = activeSockets.every(
		(s) => typeof s.data?.connectedAt === 'number' && Math.abs(now - s.data.connectedAt) <= SIMULTANEOUS_CONNECT_WINDOW_MS
	);
	return allConcurrent && activeSockets.every((s) => s.id >= socket.id);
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
const setupSocket = async (httpServer, options = {}) => {
	let redisClients = options.redisClients || null;
	if (!redisClients && options.redisUrl !== false) {
		redisClients = await createRedisClients(options.redisUrl || env.redisUrl, options.redisOptions);
	}

	const io = new Server(httpServer, {
		cors: { origin: env.clientOrigins, credentials: true },
		// A frozen app is dropped after at most ~25 s, so events stop going to dead sockets
		pingInterval: options.pingInterval || 15000,
		pingTimeout: options.pingTimeout || 10000,
	});

	if (redisClients) {
		io.adapter(createAdapter(redisClients.pubClient, redisClients.subClient));
	}
	setIO(io, redisClients);

	const pendingDisconnects = new Set();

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
		const connectedAt = new Date();
		socket.data.connectedAt = connectedAt.getTime();
		socket.join(userRoom(me));

		socket.on('newMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const content = String(payload.message ?? '').trim();
				if (!content) return reply({ ok: false, error: 'Message is empty' });
				if (content.length > MAX_LENGTH) return reply({ ok: false, error: `Message is too long (max ${MAX_LENGTH} characters)` });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id: payload._id, content });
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
				const chat = await findChatFor(chatId, me);
				if (chat) emitToUser(otherParticipant(chat, me), event, { chatId: String(chat._id), senderId: me });
			} catch {
				/* typing is best effort */
			}
		};
		socket.on('typing', typingHandler('typing'));
		socket.on('stopTyping', typingHandler('stopTyping'));

		socket.on('disconnect', () => {
			const cleanup = (async () => {
				try {
					if (await isOnline(me)) return; // another app of this person is still open on this or another instance
					const [, partners] = await Promise.all([
						User.updateOne({ _id: me }, { $set: { lastSeenAt: new Date() } }),
						partnerIdsOf(me),
					]);
					// Re-check right before broadcasting offline in case the user reconnected on another instance mid-cleanup
					if (await isOnline(me)) return;
					partners.forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: false }));
				} catch (err) {
					console.error('[socket] disconnect cleanup failed:', err.message);
				}
			})();
			pendingDisconnects.add(cleanup);
			cleanup.finally(() => pendingDisconnects.delete(cleanup));
		});

		// Handlers above are registered before anything is awaited, so an event sent right after connecting is never lost
		(async () => {
			try {
				const partners = await partnerIdsOf(me);
				const clusterSockets = await fetchSocketsForUsers([me, ...partners]);
				if (!socket.connected) return;

				const mySockets = [];
				const onlinePartners = new Set();
				for (const s of clusterSockets) {
					const uid = s.data?.userId ? String(s.data.userId) : '';
					if (uid === me) mySockets.push(s);
					else if (uid) onlinePartners.add(uid);
				}

				if (isInitialDistributedConnection(socket, mySockets)) {
					partners.forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: true }));
				}

				socket.emit('onlineUsers', partners.filter((p) => onlinePartners.has(String(p))));

				// Messages that arrived while I was offline are now delivered
				const chats = await Chat.find({ participants: me }, { _id: 1 }).lean();
				for (const chat of chats) {
					await advanceStatus({ chatId: chat._id, receiverId: me, status: 'delivered', before: connectedAt });
				}
			} catch (err) {
				console.error('[socket] connect setup failed:', err.message);
			}
		})();
	});

	const baseClose = io.close.bind(io);
	let closed = false;

	io.close = async (fn) => {
		if (closed) {
			if (fn) fn();
			return;
		}
		closed = true;
		try {
			await baseClose();
		} finally {
			await closeRedisClients(redisClients);
			setIO(null, null);
			if (fn) fn();
		}
	};

	io.shutdown = async () => {
		// Close each underlying Engine.IO transport (without sending PacketType.DISCONNECT) so clients
		// auto-reconnect to healthy instances while disconnect presence cleanup runs before adapter close
		for (const socket of io.sockets.sockets.values()) {
			socket.conn.close();
		}
		if (pendingDisconnects.size) {
			await Promise.race([
				Promise.allSettled([...pendingDisconnects]),
				new Promise((resolve) => setTimeout(resolve, 2000)),
			]);
		}
		await io.close();
	};

	return io;
};

module.exports = setupSocket;
