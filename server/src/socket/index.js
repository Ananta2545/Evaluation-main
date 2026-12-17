const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { isId, findChatFor, otherParticipant } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, isOnline, openAppsOf } = require('./realtime');
const { createMessage, advanceStatus } = require('../services/messageService');
const { createAbuseGuard, refuse } = require('../services/abuseGuard');

const MAX_LENGTH = 4000;
// The biggest real event (a 4000-character message, or 500 message ids) is far smaller; Socket.IO's default is 1 MB
const MAX_PACKET_BYTES = 64 * 1024;

const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	return chats.map((c) => String(c.participants.find((p) => String(p) !== String(userId))));
};

/**
 * Socket events (client -> server)
 *   newMessage { chatId, message, _id }     send a text message; `_id` is made up by the sender's app
 *                                             ack: { ok: true } or { ok: false, code, error, retryAfterMs? }
 *   message_delivered { chatId, messageIds }  my app has these messages
 *   messages_read { chatId, messageIds }      I'm looking at these messages
 *   typing { chatId } / stopTyping { chatId }  optional ack, like newMessage's
 * Every event is limited per person, before any database work (services/abuseGuard.js; `limits` overrides it in tests).
 * Socket events (server -> client)
 *   messageSent, newMessageReceived           a message (to the sender's apps / the receiver's apps)
 *   messages_status { chatId, messageIds, status }   ticks changed (to the sender's apps)
 *   typing / stopTyping { chatId, senderId }
 *   isOnline { userId, online }, onlineUsers [ids]
 */
const setupSocket = (httpServer, { limits } = {}) => {
	const guard = createAbuseGuard(limits);
	const io = new Server(httpServer, {
		cors: { origin: env.clientOrigins, credentials: true },
		// A frozen app is dropped after at most ~25 s, so events stop going to dead sockets
		pingInterval: 15000,
		pingTimeout: 10000,
		// A bigger packet closes the connection before it is even read
		maxHttpBufferSize: MAX_PACKET_BYTES,
	});
	setIO(io);

	io.use((socket, next) => {
		try {
			const payload = verifyToken(socket.handshake.auth?.token);
			socket.data.userId = String(payload.sub);
		} catch {
			return next(new Error('unauthorized'));
		}
		if (openAppsOf(socket.data.userId) >= guard.limits.socketsPerUser) return next(new Error('too_many_connections'));
		next();
	});

	io.on('connection', (socket) => {
		const me = socket.data.userId;
		socket.join(userRoom(me));

		// Payloads are read inside `try`, never destructured in the parameters: `emit('typing', null)` would otherwise
		// throw outside `try`, and the unhandled rejection stops the whole server
		socket.on('newMessage', async (payload, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				// First, before anything costs a database query: a flood is refused almost for free
				const limited = guard.takeMessage(me);
				if (limited) return reply(limited);
				const { chatId, message, _id } = payload ?? {};
				// Only an id made the way the app makes them counts as "the same message sent again"
				const id = isId(_id) ? _id : undefined;
				const content = typeof message === 'string' ? message.trim() : '';
				if (!content) return reply(refuse('EMPTY', 'Message is empty'));
				if (content.length > MAX_LENGTH) return reply(refuse('TOO_LONG', `Message is too long (max ${MAX_LENGTH} characters)`));
				const spam = guard.checkDuplicate(me, { id, content });
				if (spam) return reply(spam);
				const chat = await findChatFor(chatId, me);
				if (!chat) return reply(refuse('NOT_FOUND', 'Chat not found'));
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id, content });
				reply({ ok: true });
			} catch (err) {
				console.error('[socket] newMessage failed:', err.message);
				reply(refuse('SERVER_ERROR', 'Could not send the message'));
			}
		});

		// Over the limit: dropped, there is nobody to answer (the app sends one per arriving message)
		const statusHandler = (status) => async (payload) => {
			if (guard.takeReceipt(me)) return;
			try {
				const { chatId, messageIds } = payload ?? {};
				if (!Array.isArray(messageIds) || !messageIds.length) return;
				const chat = await findChatFor(chatId, me);
				if (!chat) return;
				await advanceStatus({ chatId: chat._id, receiverId: me, messageIds: messageIds.slice(0, 500), status });
			} catch (err) {
				console.error(`[socket] ${status} failed:`, err.message);
			}
		};
		socket.on('message_delivered', statusHandler('delivered'));
		socket.on('messages_read', statusHandler('read'));

		// Typing is best effort: over the limit it is dropped before the database lookup (the app hides "typing…" after
		// 6 s anyway). A caller that asks for an ack is told why.
		const typingHandler = (event) => async (payload, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			const limited = guard.takeTyping(me);
			if (limited) return reply(limited);
			try {
				const chat = await findChatFor(payload?.chatId, me);
				if (!chat) return reply(refuse('NOT_FOUND', 'Chat not found'));
				emitToUser(otherParticipant(chat, me), event, { chatId: String(chat._id), senderId: me });
				reply({ ok: true });
			} catch {
				reply(refuse('SERVER_ERROR', 'Could not send typing'));
			}
		};
		socket.on('typing', typingHandler('typing'));
		socket.on('stopTyping', typingHandler('stopTyping'));

		socket.on('disconnect', async () => {
			if (isOnline(me)) return; // another app of this person is still open
			try {
				await User.updateOne({ _id: me }, { $set: { lastSeenAt: new Date() } });
				(await partnerIdsOf(me)).forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: false }));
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
				if (firstApp) partners.forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: true }));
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
