import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus, ReplyRef } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { decryptText, encryptText, getChatPassphrase } from '~/lib/e2ee';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string; replyTo?: string | null; encrypted?: any };

type OutboxItem = { id: string; chatId: string; text: string; replyTo?: string | null; createdAt: string };
const outboxKey = (userId: string) => `vedaz-outbox:${userId}`;
const readOutbox = (userId: string): OutboxItem[] => { try { return JSON.parse(localStorage.getItem(outboxKey(userId)) || '[]'); } catch { return []; } };
const writeOutbox = (userId: string, items: OutboxItem[]) => localStorage.setItem(outboxKey(userId), JSON.stringify(items));

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [hasMore, setHasMore] = useState(false);
	const hasMoreRef = useRef(false);
	const loadingOlderRef = useRef(false);
	useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);
	useEffect(() => { loadingOlderRef.current = loadingOlder; }, [loadingOlder]);
	const [error, setError] = useState<string | null>(null);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const pending = useRef(new Map<string, Pending>());
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const me = user?._id ?? '';

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read' && !m.deletedForEveryone).map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		hasMoreRef.current = !!data.hasMore;
		setHasMore(!!data.hasMore);
		const outbox = me ? readOutbox(me).filter((i) => i.chatId === chatId).map((i) => ({ _id: i.id, chat: chatId, sender: me, content: i.text, status: 'sending' as const, createdAt: i.createdAt, reactions: [], replyTo: i.replyTo ? ({ _id: i.replyTo, sender: '', content: '' } as any) : null })) : [];
		setMessages((prev) => mergeMessages(data.messages as Message[], [...prev.filter((m) => m.status === 'sending' || m.status === 'failed'), ...outbox]));
		reportRead(data.messages);
	}, [chatId, reportRead, me]);

	const loadOlder = useCallback(async () => {
		const first = messagesRef.current.find((m) => !String(m._id).startsWith('upload-'));
		if (!first || loadingOlderRef.current || !hasMoreRef.current) return;
		loadingOlderRef.current = true;
		setLoadingOlder(true);
		try {
			const { data } = await api.get(`/messages/${chatId}`, { params: { before: first._id, limit: 50 } });
			hasMoreRef.current = !!data.hasMore;
			setHasMore(!!data.hasMore);
			setMessages((prev) => mergeMessages(data.messages as Message[], prev));
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load older messages'));
		} finally {
			loadingOlderRef.current = false;
			setLoadingOlder(false);
		}
	}, [chatId]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setHasMore(false);
		setPartnerTyping(false);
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
		const flushOutbox = () => {
			if (!me) return;
			const items = readOutbox(me).filter((i) => i.chatId === chatId);
			for (const item of items) {
				pending.current.set(item.id, { text: item.text, replyTo: item.replyTo });
				socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, message: item.text, _id: item.id, replyTo: item.replyTo || null }, (err: Error | null, res?: { ok: boolean }) => {
					if (!err && res?.ok) writeOutbox(me, readOutbox(me).filter((x) => x.id !== item.id));
					else setStatus(item.id, 'failed', ['sending']);
				});
			}
		};
		const onReconnect = () => { load().catch(() => {}); flushOutbox(); };
		socket.io.on('reconnect', onReconnect);
		if (socket.connected) flushOutbox();
		return () => {
			socket.io.off('reconnect', onReconnect);
		};
	}, [socket, load, chatId, me, setStatus]);

	// D3: decrypt encrypted messages for display
	useEffect(() => {
		let cancelled = false;
		(async () => {
			const passphrase = getChatPassphrase(chatId);
			if (!passphrase) return;
			const updates: Record<string, string> = {};
			for (const m of messagesRef.current) {
				if (m.encrypted && !(m as any)._decryptedContent) {
					const plain = await decryptText(chatId, m.encrypted as any);
					if (plain != null) updates[m._id] = plain;
				}
			}
			if (cancelled || !Object.keys(updates).length) return;
			setMessages((prev) => prev.map((m) => updates[m._id] ? ({ ...m, content: updates[m._id], _decryptedContent: updates[m._id] } as any) : m));
		})();
		return () => { cancelled = true; };
	}, [messages, chatId]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		pending.current.delete(msg._id);
		if (me) writeOutbox(me, readOutbox(me).filter((x) => x.id !== msg._id));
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

	useSocketEvent<{ chatId: string; message: Message }>('messageEdited', ({ chatId: cid, message }) => {
		if (cid !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [message]));
	});
	useSocketEvent<{ chatId: string; messageId: string; scope: 'me' | 'everyone' }>('messageDeleted', ({ chatId: cid, messageId, scope }) => {
		if (cid !== chatId) return;
		if (scope === 'me') {
			setMessages((prev) => prev.filter((m) => m._id !== messageId));
		} else {
			setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, deletedForEveryone: true, content: '', attachments: [], reactions: [], editedAt: null } : m)));
		}
	});
	useSocketEvent<{ chatId: string; messageId: string; reactions: { user: string; emoji: string }[] }>('messageReaction', ({ chatId: cid, messageId, reactions }) => {
		if (cid !== chatId) return;
		setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions } : m)));
	});

	useEffect(() => () => clearTimeout(typingTimer.current), []);



	// Files and voice notes: a "Sending..." placeholder shows while they upload, then the real message replaces it
	const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string, opts?: { content?: string; replyTo?: string | null }) => {
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) return toast.info(`You can only send up to 5 ${type} at a time.`);
			const form = new FormData();
			form.append('chatId', chatId);
			const caption = (opts?.content || '').trim();
			if (caption) form.append('content', caption);
			if (opts?.replyTo) form.append('replyTo', opts.replyTo);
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
		async (text: string, replyTo?: ReplyRef | null) => {
			const content = text.trim();
			if (!content) return;
			const id = makeMessageId();
			const replyToId = replyTo?._id || null;
			const encrypted = await encryptText(chatId, content).catch(() => null);
			const optimistic: Message = {
				_id: id,
				chat: chatId,
				sender: me,
				content,
				status: 'sending',
				createdAt: new Date().toISOString(),
				reactions: [],
				replyTo: replyTo || null,
				encrypted: encrypted as any,
			};
			setMessages((prev) => mergeMessages(prev, [optimistic]));
			pending.current.set(id, { text: content, replyTo: replyToId, encrypted });
			// C2: keep an offline outbox so messages survive reload/disconnect
			if (me && !encrypted) {
				const items = readOutbox(me).filter((x) => x.id !== id);
				items.push({ id, chatId, text: content, replyTo: replyToId, createdAt: optimistic.createdAt });
				writeOutbox(me, items);
			}
			if (!socket) return setStatus(id, 'failed');
			socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, message: encrypted ? '' : content, _id: id, replyTo: replyToId || null, encrypted: encrypted || undefined }, (err: Error | null, res?: { ok: boolean }) => {
				if (err || !res?.ok) setStatus(id, 'failed', ['sending']);
			});
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, setStatus]
	);

	const retry = useCallback(
		(id: string) => {
			const p = pending.current.get(id);
			if (!p) return;
			setStatus(id, 'sending');
			if (!socket) return setStatus(id, 'failed');
			socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, message: p.encrypted ? '' : p.text, _id: id, replyTo: p.replyTo || null, encrypted: p.encrypted || undefined }, (err: Error | null, res?: { ok: boolean }) => {
				if (err || !res?.ok) setStatus(id, 'failed', ['sending']);
			});
		},
		[setStatus, socket, chatId]
	);

	const editMessage = useCallback(
		async (messageId: string, content: string) => {
			const { data } = await api.patch(`/messages/${messageId}`, { content });
			setMessages((prev) => mergeMessages(prev, [data.message]));
			return data.message as Message;
		},
		[]
	);

	const deleteMessage = useCallback(async (messageId: string, scope: 'me' | 'everyone') => {
		await api.post(`/messages/${messageId}/delete`, { scope });
		if (scope === 'me') setMessages((prev) => prev.filter((m) => m._id !== messageId));
		else setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, deletedForEveryone: true, content: '', attachments: [], reactions: [], editedAt: null } : m)));
	}, []);

	const reactToMessage = useCallback(async (messageId: string, emoji: string) => {
		const { data } = await api.post(`/messages/${messageId}/react`, { emoji });
		setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: data.reactions } : m)));
	}, []);

	const loadAround = useCallback(async (messageId: string) => {
		const { data } = await api.get(`/messages/${chatId}/around/${messageId}`);
		setMessages((prev) => mergeMessages(data.messages as Message[], prev));
		hasMoreRef.current = !!data.hasMoreBefore;
		setHasMore(!!data.hasMoreBefore);
		return data.messages as Message[];
	}, [chatId]);

	// "typing..." for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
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

	return { messages, uploads, loading, loadingOlder, hasMore, error, partnerTyping, send, sendFiles, retry, notifyTyping, loadOlder, loadAround, editMessage, deleteMessage, reactToMessage };
};
