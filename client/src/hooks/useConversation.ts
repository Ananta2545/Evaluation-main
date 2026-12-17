import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { rememberPlain, useE2EE } from '~/context/E2EEContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Envelope } from '~/crypto/e2ee';
import type { Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string };

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, who is typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser. The server saves it with the same
 * id and answers with `messageSent` ("sent"). No answer in 10 s -> "failed", and the retry button sends the same id again
 * (the server stores a message id only once, so a retry can never duplicate it).
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const { encrypt, syncChat } = useE2EE();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	// who is typing (in a group, several people can be)
	const [typingIds, setTypingIds] = useState<string[]>([]);
	const pending = useRef(new Map<string, Pending>());
	const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const me = user?._id ?? '';

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.type !== 'system' && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		setMessages((prev) => mergeMessages(data.messages as Message[], prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
		reportRead(data.messages);
	}, [chatId, reportRead]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setTypingIds([]);
		load()
			.catch((err) => !cancelled && setError(errorMessage(err, 'Could not load messages')))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId, !!socket]);

	// After a lost connection comes back, fetch what was missed meanwhile
	useEffect(() => {
		if (!socket) return;
		const onReconnect = () => load().catch(() => {});
		socket.io.on('reconnect', onReconnect);
		return () => {
			socket.io.off('reconnect', onReconnect);
		};
	}, [socket, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		pending.current.delete(msg._id);
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
		setTypingIds((prev) => prev.filter((id) => id !== msg.sender));
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	const stopTypingOf = useCallback((senderId: string) => {
		clearTimeout(typingTimers.current.get(senderId));
		typingTimers.current.delete(senderId);
		setTypingIds((prev) => prev.filter((id) => id !== senderId));
	}, []);

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setTypingIds((prev) => (prev.includes(e.senderId) ? prev : [...prev, e.senderId]));
		clearTimeout(typingTimers.current.get(e.senderId));
		typingTimers.current.set(e.senderId, setTimeout(() => stopTypingOf(e.senderId), 6000)); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string; senderId: string }>('stopTyping', (e) => e.chatId === chatId && stopTypingOf(e.senderId));
	useEffect(() => {
		const timers = typingTimers.current;
		return () => timers.forEach(clearTimeout);
	}, []);

	// Encrypts the text for the chat's current key and sends it. If the key changed meanwhile (people joined or left), the
	// server says so: the app gets the new key and tries once more.
	const emitText = useCallback(
		async (id: string, text: string, retried = false): Promise<void> => {
			if (!socket) return setStatus(id, 'failed');
			let enc: Envelope;
			try {
				enc = await encrypt(chatId, id, text);
			} catch {
				return setStatus(id, 'failed', ['sending']);
			}
			socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, enc, _id: id }, async (err: Error | null, res?: { ok: boolean; code?: string }) => {
				if (err) return setStatus(id, 'failed', ['sending']);
				if (res?.ok) return;
				if (!retried && (res?.code === 'KEY_ROTATION_REQUIRED' || res?.code === 'KEY_EPOCH_MISMATCH')) {
					await syncChat(chatId, true).catch(() => {});
					return emitText(id, text, true);
				}
				setStatus(id, 'failed', ['sending']);
			});
		},
		[socket, chatId, setStatus, encrypt, syncChat]
	);

	// Files and voice notes: a "Sending…" placeholder shows while they upload, then the real message replaces it
	const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string) => {
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) return toast.info(`You can only send up to 5 ${type} at a time.`);
			const form = new FormData();
			form.append('chatId', chatId);
			if (Array.isArray(files)) files.forEach((f) => form.append('files', f));
			else {
				// A voice note: named after the format the browser recorded, so it plays everywhere
				const mime = (files.type || 'audio/webm').split(';')[0];
				const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
				form.append('files', files, `${type}_${Date.now()}.${ext}`);
			}
			const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const label = type === 'audio' ? 'voice message' : `${list.length} ${type.toLowerCase().replace(/s$/, '')}${list.length > 1 ? 's' : ''}`;
			setUploads((prev) => [...prev, { id: uploadId, label }]);
			try {
				const { data } = await api.post('/messages/attachments', form, { timeout: 120_000 });
				setMessages((prev) => mergeMessages(prev, [data.message]));
			} catch (err) {
				toast.error(errorMessage(err, `Failed to send ${type}`));
			} finally {
				setUploads((prev) => prev.filter((u) => u.id !== uploadId));
			}
		},
		[chatId]
	);

	const send = useCallback(
		(text: string) => {
			const content = text.trim();
			if (!content) return;
			const id = makeMessageId();
			setMessages((prev) => mergeMessages(prev, [{ _id: id, chat: chatId, sender: me, content, status: 'sending', createdAt: new Date().toISOString() }]));
			rememberPlain(id, content); // shown at once; the server only ever has the encrypted copy
			pending.current.set(id, { text: content });
			emitText(id, content);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, emitText]
	);

	const retry = useCallback(
		(id: string) => {
			const p = pending.current.get(id);
			if (!p) return;
			setStatus(id, 'sending');
			emitText(id, p.text);
		},
		[setStatus, emitText]
	);

	// "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
	const lastTypingSent = useRef(0);
	const stopTimer = useRef<ReturnType<typeof setTimeout>>();
	const notifyTyping = useCallback(() => {
		const now = Date.now();
		if (now - lastTypingSent.current > 2500) {
			lastTypingSent.current = now;
			socket?.emit('typing', { chatId });
		}
		clearTimeout(stopTimer.current);
		stopTimer.current = setTimeout(() => {
			lastTypingSent.current = 0;
			socket?.emit('stopTyping', { chatId });
		}, 2000);
	}, [socket, chatId]);
	useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

	return { messages, uploads, loading, error, typingIds, send, sendFiles, retry, notifyTyping };
};
