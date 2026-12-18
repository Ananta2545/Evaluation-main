const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { findChatFor, otherParticipant } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, isOnline } = require('./realtime');
const { createMessage, setReaction, editMessage, deleteMessage, advanceStatus } = require('../services/messageService');

const MAX_LENGTH = 4000;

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
 *   reactToMessage { chatId, messageId, emoji }  set/change/remove my reaction; ack has the updated message
 *   editMessage { chatId, messageId, content }  sender only, within 15 minutes; ack has the updated message
 *   deleteMessage { chatId, messageId, mode }   mode = "me" or "everyone" (sender only, within 15 minutes)
 * Socket events (server -> client)
 *   messageSent, newMessageReceived           a message (to the sender's apps / the receiver's apps)
 *   messageReaction                           a message's reactions changed (to both people in the chat)
 *   messageEdited                            a message's text changed (to both people in the chat)
 *   messageDeleted                           a message was deleted (placeholder + chat-list preview)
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
				const content = String(payload.message ?? '').trim();
				if (!content) return reply({ ok: false, error: 'Message is empty' });
				if (content.length > MAX_LENGTH) return reply({ ok: false, error: `Message is too long (max ${MAX_LENGTH} characters)` });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				// The receiver comes from the chat, never from the client
				await createMessage({ chat, senderId: me, id: payload._id, content, replyTo: payload.replyTo || null });
				reply({ ok: true });
			} catch (err) {
				console.error('[socket] newMessage failed:', err.message);
				const msg = err.message === 'Reply target not found in this chat' || err.message === 'Invalid reply target' ? err.message : 'Could not send the message';
				reply({ ok: false, error: msg });
			}
		});

		socket.on('reactToMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				const message = await setReaction({
					chatId: chat._id,
					messageId: payload.messageId,
					userId: me,
					emoji: payload.emoji || '',
				});
				reply({ ok: true, message });
			} catch (err) {
				console.error('[socket] reactToMessage failed:', err.message);
				reply({ ok: false, error: err.status ? err.message : 'Could not save the reaction' });
			}
		});

		socket.on('editMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				const message = await editMessage({
					chatId: chat._id,
					messageId: payload.messageId,
					userId: me,
					content: payload.content,
				});
				reply({ ok: true, message });
			} catch (err) {
				console.error('[socket] editMessage failed:', err.message);
				reply({ ok: false, error: err.status ? err.message : 'Could not edit the message' });
			}
		});

		socket.on('deleteMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				const result = await deleteMessage({
					chatId: chat._id,
					messageId: payload.messageId,
					userId: me,
					mode: payload.mode || 'me',
				});
				reply({ ok: true, ...result });
			} catch (err) {
				console.error('[socket] deleteMessage failed:', err.message);
				reply({ ok: false, error: err.status ? err.message : 'Could not delete the message' });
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

		socket.on('disconnect', async () => {
			if (isOnline(me)) return; // another app of this person is still open
			try {
				const lastSeenAt = new Date();
				await User.updateOne({ _id: me }, { $set: { lastSeenAt } });
				(await partnerIdsOf(me)).forEach((p) => emitToUser(p, 'isOnline', { userId: me, online: false, lastSeenAt: lastSeenAt.toISOString() }));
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
