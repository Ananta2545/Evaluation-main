import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import {
	enqueueOutbox,
	OUTBOX_CHANGE_EVENT,
	readOutbox,
	removeOutboxEntry,
	setOutboxFailed,
	type OutboxEntry,
} from '~/lib/outbox';
import { toast } from 'sonner';

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser, and is written to the durable
 * outbox before anything goes on the socket. `useOutboxSync` sends queued entries in order whenever the connection is
 * available (including after a reload or a reconnect), resending the same id if an ack was lost. The server stores a
 * message id only once, so a retry can never duplicate it.
 */
const toOutboxMessage = (entry: OutboxEntry, me: string): Message => ({
	_id: entry._id,
	chat: entry.chatId,
	sender: me,
	content: entry.content,
	status: entry.failed ? 'failed' : 'sending',
	createdAt: entry.createdAt,
});

const outboxForChat = (userId: string, chatId: string) => readOutbox(userId).filter((entry) => entry.chatId === chatId);

export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const me = user?._id ?? '';

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. Anything already on screen stays (a message can arrive while this request is in flight).
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		const incoming = data.messages as Message[];
		if (me) {
			const confirmed = new Set(incoming.map((m) => String(m._id)));
			for (const entry of readOutbox(me)) {
				if (confirmed.has(entry._id)) removeOutboxEntry(me, entry._id);
			}
		}
		setMessages((prev) => mergeMessages(incoming, prev));
		reportRead(incoming);
	}, [chatId, reportRead, me]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setPartnerTyping(false);
		// Keep queued messages on screen even if the page is reloaded while offline and loading fails.
		setMessages(me ? outboxForChat(me, chatId).map((entry) => toOutboxMessage(entry, me)) : []);
		load()
			.catch((err) => !cancelled && setError(errorMessage(err, 'Could not load messages')))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId, !!socket, me]);

	// Reflect outbox state changes: a server rejection turns "sending" into "failed", and retry turns it back.
	useEffect(() => {
		if (!me) return;
		const sync = () => {
			const queued = new Map(
				outboxForChat(me, chatId).map((entry) => [entry._id, entry.failed ? ('failed' as const) : ('sending' as const)])
			);
			setMessages((prev) =>
				prev.map((m) => {
					const status = queued.get(m._id);
					if (!status || status === m.status || (m.status !== 'sending' && m.status !== 'failed')) return m;
					return { ...m, status };
				})
			);
		};
		sync();
		window.addEventListener(OUTBOX_CHANGE_EVENT, sync);
		return () => window.removeEventListener(OUTBOX_CHANGE_EVENT, sync);
	}, [me, chatId]);

	// After a lost connection comes back, fetch what was missed meanwhile
	useEffect(() => {
		if (!socket) return;
		const onConnect = () => load().catch(() => {});
		socket.on('connect', onConnect);
		return () => {
			socket.off('connect', onConnect);
		};
	}, [socket, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		// The server has this message (ack may have been lost, or another tab sent it): it no longer needs queuing.
		if (me && msg.sender === me) removeOutboxEntry(me, msg._id);
		if (msg.chat !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setPartnerTyping(true);
		clearTimeout(typingTimer.current);
		typingTimer.current = setTimeout(() => setPartnerTyping(false), 6000); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string }>('stopTyping', (e) => e.chatId === chatId && setPartnerTyping(false));
	useEffect(() => () => clearTimeout(typingTimer.current), []);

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
			if (!content || !me) return;
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
			const id = makeMessageId();
			const createdAt = new Date().toISOString();
			setMessages((prev) => mergeMessages(prev, [{ _id: id, chat: chatId, sender: me, content, status: 'sending', createdAt }]));
			// Persist before the socket sees it; the outbox hook drains it now or when the connection is back.
			enqueueOutbox(me, { _id: id, chatId, content, createdAt });
		},
		[chatId, me, socket]
	);

	const retry = useCallback(
		(id: string) => {
			if (me) setOutboxFailed(me, id, false);
		},
		[me]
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

	return { messages, uploads, loading, error, partnerTyping, send, sendFiles, retry, notifyTyping };
};
