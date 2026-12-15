import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string };

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser. The server saves it with the same
 * id and answers with `messageSent` ("sent"). No answer in 10 s -> "failed", and the retry button sends the same id again
 * (the server stores a message id only once, so a retry can never duplicate it).
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [hasMoreOlder, setHasMoreOlder] = useState(false);
	const [hasMoreNewer, setHasMoreNewer] = useState(false);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [loadingNewer, setLoadingNewer] = useState(false);
	const [jumping, setJumping] = useState(false);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const pending = useRef(new Map<string, Pending>());
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const atLatestRef = useRef(true);
	atLatestRef.current = !hasMoreNewer;
	const me = user?._id ?? '';

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		setHasMoreOlder(!!data.hasMore);
		setHasMoreNewer(false);
		setMessages((prev) => mergeMessages(data.messages as Message[], prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
		reportRead(data.messages);
	}, [chatId, reportRead]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setHasMoreOlder(false);
		setHasMoreNewer(false);
		setJumping(false);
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
		const onReconnect = () => {
			if (atLatestRef.current) load().catch(() => {});
		};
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
		if (!atLatestRef.current) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setPartnerTyping(false);
		if (!atLatestRef.current) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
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

	const emitText = useCallback(
		(id: string, text: string) => {
			if (!socket) return setStatus(id, 'failed');
			socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, message: text, _id: id }, (err: Error | null, res?: { ok: boolean }) => {
				if (err || !res?.ok) setStatus(id, 'failed', ['sending']);
			});
		},
		[socket, chatId, setStatus]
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
				if (!atLatestRef.current) await load();
				else setMessages((prev) => mergeMessages(prev, [data.message]));
			} catch (err) {
				toast.error(errorMessage(err, `Failed to send ${type}`));
			} finally {
				setUploads((prev) => prev.filter((u) => u.id !== uploadId));
			}
		},
		[chatId, load]
	);

	const send = useCallback(
		(text: string) => {
			const content = text.trim();
			if (!content) return;
			const id = makeMessageId();
			const optimistic: Message = { _id: id, chat: chatId, sender: me, content, status: 'sending', createdAt: new Date().toISOString() };
			if (!atLatestRef.current) {
				setMessages([optimistic]);
				load().catch(() => {});
			} else {
				setMessages((prev) => mergeMessages(prev, [optimistic]));
			}
			pending.current.set(id, { text: content });
			emitText(id, content);
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, emitText, load]
	);

	const loadOlder = useCallback(async () => {
		if (loadingOlder || !hasMoreOlder || messagesRef.current.length === 0) return;
		const before = messagesRef.current[0]._id;
		setLoadingOlder(true);
		try {
			const { data } = await api.get(`/messages/${chatId}`, { params: { before } });
			setHasMoreOlder(!!data.hasMore);
			setMessages((prev) => mergeMessages(data.messages as Message[], prev));
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load older messages'));
		} finally {
			setLoadingOlder(false);
		}
	}, [chatId, hasMoreOlder, loadingOlder]);

	const loadNewer = useCallback(async () => {
		if (loadingNewer || !hasMoreNewer || messagesRef.current.length === 0) return;
		const after = messagesRef.current[messagesRef.current.length - 1]._id;
		setLoadingNewer(true);
		try {
			const { data } = await api.get(`/messages/${chatId}`, { params: { after } });
			const newer = data.messages as Message[];
			setHasMoreNewer(!!data.hasNewer);
			setMessages((prev) => mergeMessages(prev, newer));
			reportRead(newer);
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load newer messages'));
		} finally {
			setLoadingNewer(false);
		}
	}, [chatId, hasMoreNewer, loadingNewer, reportRead]);

	const jumpToMessage = useCallback(
		async (targetId: string) => {
			if (messagesRef.current.some((m) => m._id === targetId)) return true;
			setJumping(true);
			try {
				const { data } = await api.get(`/messages/${chatId}`, { params: { around: targetId, limit: 50 } });
				const windowMsgs = data.messages as Message[];
				const currentIds = new Set(messagesRef.current.map((m) => m._id));
				const overlapsLatest = atLatestRef.current && windowMsgs.some((m) => currentIds.has(m._id));

				if (overlapsLatest || !data.hasNewer) {
					setMessages((prev) => mergeMessages(windowMsgs, overlapsLatest ? prev : prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
					setHasMoreNewer(false);
				} else {
					setMessages(windowMsgs);
					setHasMoreNewer(true);
				}
				setHasMoreOlder(!!data.hasMore);
				reportRead(windowMsgs);
				return windowMsgs.some((m) => m._id === targetId);
			} catch (err) {
				toast.error(errorMessage(err, 'Could not jump to message'));
				return false;
			} finally {
				setJumping(false);
			}
		},
		[chatId, reportRead]
	);

	const jumpToLatest = useCallback(async () => {
		setJumping(true);
		try {
			await load();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load latest messages'));
		} finally {
			setJumping(false);
		}
	}, [load]);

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

	return {
		messages,
		uploads,
		loading,
		error,
		hasMoreOlder,
		hasMoreNewer,
		loadingOlder,
		loadingNewer,
		jumping,
		partnerTyping,
		send,
		sendFiles,
		retry,
		notifyTyping,
		loadOlder,
		loadNewer,
		jumpToMessage,
		jumpToLatest,
	};
};
