import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageReaction, MessageStatus } from '~/types';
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
	const [partnerTyping, setPartnerTyping] = useState(false);
	const pending = useRef(new Map<string, Pending>());
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	// server-confirmed reactions per message, for rolling back a failed optimistic tap without losing the other person's changes
	const confirmedReactions = useRef(new Map<string, MessageReaction[]>());
	// newest reaction version applied per message, so late/out-of-order live events cannot undo a newer one
	const reactionVersions = useRef(new Map<string, number>());
	// the latest tap per message; older acknowledgements/timeouts are ignored
	const reactionSeq = useRef(new Map<string, number>());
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

	/** Applies a server-confirmed reaction list and remembers it as the rollback point. */
	const applyReactionUpdate = useCallback((messageId: string, reactions: MessageReaction[], version?: number) => {
		if (typeof version === 'number') {
			const known = reactionVersions.current.get(messageId) ?? 0;
			if (version < known) return;
			reactionVersions.current.set(messageId, version);
		}
		confirmedReactions.current.set(messageId, reactions);
		setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions } : m)));
	}, []);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		const fetched = data.messages as Message[];
		fetched.forEach((m) => confirmedReactions.current.set(m._id, m.reactions ?? []));
		setMessages((prev) => mergeMessages(fetched, prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
		reportRead(fetched);
	}, [chatId, reportRead]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setPartnerTyping(false);
		confirmedReactions.current.clear();
		reactionVersions.current.clear();
		reactionSeq.current.clear();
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
		if (!confirmedReactions.current.has(msg._id)) confirmedReactions.current.set(msg._id, msg.reactions ?? []);
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		if (!confirmedReactions.current.has(msg._id)) confirmedReactions.current.set(msg._id, msg.reactions ?? []);
		setMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageId: string; reactions: MessageReaction[]; version: number }>('messageReactions', (e) => {
		if (e.chatId !== chatId) return;
		applyReactionUpdate(e.messageId, e.reactions, e.version);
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
			pending.current.set(id, { text: content });
			emitText(id, content);
			clearTimeout(typingTimer.current);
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

	/**
	 * Adds, changes or removes my reaction right away, then confirms it with the server.
	 * If the server refuses or does not answer, only my own reaction is put back.
	 */
	const react = useCallback(
		(messageId: string, emoji: string | null) => {
			if (!socket || !socket.connected) {
				toast.error('You are offline');
				return;
			}
			const target = messagesRef.current.find((m) => m._id === messageId);
			if (!target) return;
			const beforeTap = target.reactions ?? [];
			const optimistic = beforeTap.filter((r) => r.user !== me);
			if (emoji) optimistic.push({ user: me, emoji });

			const seq = (reactionSeq.current.get(messageId) ?? 0) + 1;
			reactionSeq.current.set(messageId, seq);
			setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: optimistic } : m)));

			socket.timeout(SEND_TIMEOUT_MS).emit(
				'reactToMessage',
				{ chatId, messageId, emoji },
				(err: Error | null, res?: { ok: boolean; error?: string; reactions?: MessageReaction[]; version?: number }) => {
					if (reactionSeq.current.get(messageId) !== seq) return; // a newer tap took over
					if (err || !res?.ok) {
						// Back to the latest server-confirmed list, so the other person's live changes are kept
						const confirmed = confirmedReactions.current.get(messageId) ?? beforeTap;
						setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: confirmed } : m)));
						toast.error(err ? 'Could not update reaction. Check your connection.' : res?.error || 'Could not update reaction');
						return;
					}
					if (res.reactions) applyReactionUpdate(messageId, res.reactions, res.version);
				}
			);
		},
		[socket, chatId, me, applyReactionUpdate]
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

	return { messages, uploads, loading, error, partnerTyping, send, sendFiles, retry, react, notifyTyping };
};
