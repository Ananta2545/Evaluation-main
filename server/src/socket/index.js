const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { findChatFor, othersOf } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, emitToUsers, isOnline } = require('./realtime');
const { createMessage, advanceStatus } = require('../services/messageService');

const e2ee = require('../utils/e2eeFormat');

// Everyone who shares a chat with this person (the partner of each one-to-one chat, the other members of each group)
const partnerIdsOf = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	return [...new Set(chats.flatMap((c) => othersOf(c, userId)))];
};

/**
 * Socket events (client -> server)
 *   newMessage { chatId, enc, _id }         send a text message, encrypted by the sender's app: enc = { epoch, iv, ct };
 *                                           `_id` is made up by the sender's app. Plaintext is refused.
 *   message_delivered { chatId, messageIds }  my app has these messages
 *   messages_read { chatId, messageIds }      I'm looking at these messages
 *   typing { chatId } / stopTyping { chatId }   (sent to every other member of the chat)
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
				// The server stores ciphertext only: a plaintext message is refused, and the envelope must use the chat's current key
				if (payload.message !== undefined) return reply({ ok: false, error: 'Messages must be encrypted', code: 'PLAINTEXT' });
				let enc;
				try {
					enc = e2ee.envelope(payload.enc);
				} catch (err) {
					return reply({ ok: false, error: err.message });
				}
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				if (chat.needsRotation) return reply({ ok: false, error: 'The chat key must be renewed first', code: 'KEY_ROTATION_REQUIRED' });
				if (enc.epoch !== chat.keyEpoch) return reply({ ok: false, error: 'The chat key has changed', code: 'KEY_EPOCH_MISMATCH' });
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id: payload._id, enc });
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
				await advanceStatus({ chat, receiverId: me, messageIds: payload.messageIds.slice(0, 500), status });
			} catch (err) {
				console.error(`[socket] ${status} failed:`, err.message);
			}
		};
		socket.on('message_delivered', statusHandler('delivered'));
		socket.on('messages_read', statusHandler('read'));

		const typingHandler = (event) => async ({ chatId } = {}) => {
			try {
				const chat = await findChatFor(chatId, me);
				if (chat) emitToUsers(othersOf(chat, me), event, { chatId: String(chat._id), senderId: me });
			} catch {
				/* typing is best effort */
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
				const chats = await Chat.find({ participants: me }, { participants: 1 }).lean();
				for (const chat of chats) await advanceStatus({ chat, receiverId: me, status: 'delivered' });
			} catch (err) {
				console.error('[socket] connect setup failed:', err.message);
			}
		})();
	});

	return io;
};

module.exports = setupSocket;
