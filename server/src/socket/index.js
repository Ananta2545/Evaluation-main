const { Server } = require('socket.io');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const env = require('../config/env');
const { verifyToken } = require('../utils/token');
const { findChatFor, otherParticipant } = require('../utils/chatAccess');
const { setIO, userRoom, emitToUser, isOnline } = require('./realtime');
const { createMessage, advanceStatus, editMessage, deleteMessage, reactToMessage } = require('../services/messageService');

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
				const content = String(payload.message ?? '').trim();
				if (!content) return reply({ ok: false, error: 'Message is empty' });
				if (content.length > MAX_LENGTH) return reply({ ok: false, error: `Message is too long (max ${MAX_LENGTH} characters)` });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });

				// B1: validate replyTo belongs to the same chat and snapshot it
				let replyTo = null;
				if (payload.replyTo?._id) {
					const mongoose = require('mongoose');
					if (mongoose.isValidObjectId(payload.replyTo._id)) {
						const Message = require('../models/message.model');
						const original = await Message.findOne({ _id: payload.replyTo._id, chat: chat._id }, { content: 1, sender: 1 }).lean();
						if (original) {
							replyTo = {
								_id: original._id,
								content: original.deletedForEveryone ? '' : (original.content || ''),
								sender: original.sender,
							};
						}
					}
				}

				await createMessage({ chat, senderId: me, id: payload._id, content, replyTo });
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

		// B4: edit a message via socket
		socket.on('editMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const content = String(payload.content ?? '').trim();
				if (!content) return reply({ ok: false, error: 'Content is required' });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				const dto = await editMessage({ messageId: payload.messageId, senderId: me, content, chat });
				reply({ ok: true, message: dto });
			} catch (err) {
				reply({ ok: false, error: err.message || 'Could not edit the message' });
			}
		});

		// B3: delete a message via socket
		socket.on('deleteMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				await deleteMessage({ messageId: payload.messageId, senderId: me, chat, forEveryone: !!payload.forEveryone });
				reply({ ok: true });
			} catch (err) {
				reply({ ok: false, error: err.message || 'Could not delete the message' });
			}
		});

		// B2: react to a message via socket
		socket.on('reactToMessage', async (payload = {}, ack) => {
			const reply = typeof ack === 'function' ? ack : () => {};
			try {
				const emoji = String(payload.emoji ?? '').trim();
				if (!emoji) return reply({ ok: false, error: 'Emoji is required' });
				const chat = await findChatFor(payload.chatId, me);
				if (!chat) return reply({ ok: false, error: 'Chat not found' });
				const dto = await reactToMessage({ messageId: payload.messageId, userId: me, emoji, chat });
				reply({ ok: true, message: dto });
			} catch (err) {
				reply({ ok: false, error: err.message || 'Could not save reaction' });
			}
		});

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
