import axios from 'axios';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import {
	enqueueOutbox,
	flushOutbox,
	listOutbox,
	removeOutbox,
	subscribeOutbox,
	toOutboxMessage,
	updateOutboxStatus,
	type OutboxFile,
	type OutboxItem,
} from '~/utils/outbox';
import { toast } from 'sonner';

const kindOfFile = (mime: string): OutboxFile['kind'] => {
	if (mime.startsWith('image/')) return 'image';
	if (mime.startsWith('video/')) return 'video';
	if (mime.startsWith('audio/')) return 'audio';
	return 'file';
};

const msgsCacheKey = (userId: string, chatId: string) => `vedaz-chat-msgs:${userId}:${chatId}`;
const readCachedMsgs = (userId: string, chatId: string): Message[] => {
	try {
		return JSON.parse(localStorage.getItem(msgsCacheKey(userId, chatId)) || '[]') as Message[];
	} catch {
		return [];
	}
};
const writeCachedMsgs = (userId: string, chatId: string, list: Message[]) => {
	try {
		localStorage.setItem(msgsCacheKey(userId, chatId), JSON.stringify(list.slice(-50)));
	} catch {
		/* storage unavailable */
	}
};

/**
 * Everything about one open conversation: its messages, offline-capable sending (IndexedDB outbox + FIFO flush
 * for both text and media), retry, ticks, and typing.
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket, connected } = useSocket();
	const [serverMessages, setServerMessages] = useState<Message[]>([]);
	const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	const me = user?._id ?? '';

	const messages = useMemo(
		() => mergeMessages(serverMessages, outboxItems.map(toOutboxMessage)),
		[serverMessages, outboxItems]
	);
	messagesRef.current = messages;
	const queuedCount = useMemo(() => outboxItems.filter((i) => i.status === 'sending').length, [outboxItems]);

	const refreshOutbox = useCallback(async () => {
		if (!me) return;
		setOutboxItems(await listOutbox(me, chatId));
	}, [me, chatId]);

	// Hydrate persisted outbox messages for this chat immediately and stay in sync across tabs
	useEffect(() => {
		let active = true;
		if (!me) {
			setOutboxItems([]);
			return;
		}
		const sync = () => {
			void listOutbox(me, chatId).then((items) => {
				if (active) setOutboxItems(items);
			});
		};
		sync();
		const unsubscribe = subscribeOutbox(sync);
		return () => {
			active = false;
			unsubscribe();
		};
	}, [me, chatId]);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && connected && document.visibilityState === 'visible') {
				socket.emit('messages_read', { chatId, messageIds: ids });
			}
		},
		[socket, connected, chatId, me]
	);

	// Loads the latest page. Server-confirmed messages also prune any stale outbox entries that already landed.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		const fetched = data.messages as Message[];
		setServerMessages((prev) => {
			const merged = mergeMessages(prev, fetched);
			if (me) writeCachedMsgs(me, chatId, merged);
			return merged;
		});
		setError(null);
		reportRead(fetched);
		if (me) {
			const confirmedIds = new Set(fetched.map((m) => m._id));
			const queued = await listOutbox(me, chatId);
			await Promise.all(queued.filter((q) => confirmedIds.has(q._id)).map((q) => removeOutbox(q._id)));
		}
	}, [chatId, me, reportRead]);

	useEffect(() => {
		let cancelled = false;
		const cached = me ? readCachedMsgs(me, chatId) : [];
		setLoading(cached.length === 0);
		setError(null);
		setServerMessages(cached);
		setPartnerTyping(false);
		load()
			.catch((err) => {
				if (cancelled) return;
				const isNetworkErr = axios.isAxiosError(err) && !err.response;
				if (!isNetworkErr) setError(errorMessage(err, 'Could not load messages'));
			})
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId]);

	// After a lost connection comes back, fetch what was missed meanwhile and drain any queued messages
	useEffect(() => {
		if (!connected || !socket) return;
		load().catch(() => {});
		if (me) void flushOutbox(socket, me);
	}, [connected, socket, me, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		setServerMessages((prev) => mergeMessages(prev, [msg]));
		void removeOutbox(msg._id);
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setServerMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setServerMessages((prev) =>
			mergeMessages(
				prev,
				prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))
			)
		);
	});

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setPartnerTyping(true);
		clearTimeout(typingTimer.current);
		typingTimer.current = setTimeout(() => setPartnerTyping(false), 6000); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string }>('stopTyping', (e) => e.chatId === chatId && setPartnerTyping(false));
	useEffect(() => () => clearTimeout(typingTimer.current), []);

	const uploads: { id: string; label: string }[] = [];

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string) => {
			if (!me) return;
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) {
				toast.info(`You can only send up to 5 ${type} at a time.`);
				return;
			}
			const outboxFiles: OutboxFile[] = Array.isArray(files)
				? files.map((f) => ({ blob: f, name: f.name || 'file', type: f.type || 'application/octet-stream', kind: kindOfFile(f.type || '') }))
				: (() => {
						const mime = (files.type || 'audio/webm').split(';')[0];
						const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
						return [{ blob: files, name: `${type}_${Date.now()}.${ext}`, type: mime, kind: 'audio' as const }];
					})();

			const id = makeMessageId();
			const createdAt = new Date().toISOString();
			const optimistic: OutboxItem = { _id: id, userId: me, chatId, content: '', createdAt, seq: Date.now() * 1000, status: 'sending', files: outboxFiles };
			setOutboxItems((prev) => [...prev, optimistic]);
			await enqueueOutbox({ _id: id, userId: me, chatId, content: '', createdAt, files: outboxFiles });
			if (socket && connected) void flushOutbox(socket, me);
		},
		[chatId, me, socket, connected]
	);

	const send = useCallback(
		(text: string) => {
			const content = text.trim();
			if (!content || !me) return;
			const id = makeMessageId();
			const createdAt = new Date().toISOString();
			const optimistic: OutboxItem = { _id: id, userId: me, chatId, content, createdAt, seq: Date.now() * 1000, status: 'sending' };
			setOutboxItems((prev) => [...prev, optimistic]);
			void enqueueOutbox({ _id: id, userId: me, chatId, content, createdAt }).then(() => {
				if (socket && connected) void flushOutbox(socket, me);
			});
			clearTimeout(typingTimer.current);
			if (connected) socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, connected]
	);

	const retry = useCallback(
		(id: string) => {
			if (!me) return;
			void updateOutboxStatus(id, 'sending').then(() => {
				void refreshOutbox();
				if (socket && connected) void flushOutbox(socket, me);
			});
		},
		[me, socket, connected, refreshOutbox]
	);

	// "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
	const lastTypingSent = useRef(0);
	const stopTimer = useRef<ReturnType<typeof setTimeout>>();
	const notifyTyping = useCallback(() => {
		if (!connected) return;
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
	}, [socket, connected, chatId]);
	useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

	return { messages, uploads, loading, error, partnerTyping, queuedCount, send, sendFiles, retry, notifyTyping };
};
