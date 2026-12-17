import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageReaction, MessageStatus, ReactionEmoji } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { applyOptimisticReaction, getUserReaction } from '~/utils/reactions';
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
	const reactionSeqRef = useRef(new Map<string, number>());
	const localReactionOpRef = useRef(new Map<string, number>());
	const reactionQueueRef = useRef(new Map<string, Promise<void>>());
	const confirmedReactionsRef = useRef(new Map<string, MessageReaction[]>());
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
		reactionSeqRef.current.clear();
		for (const m of data.messages as Message[]) {
			confirmedReactionsRef.current.set(m._id, m.reactions ?? []);
		}
		setMessages((prev) => mergeMessages(data.messages as Message[], prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
		reportRead(data.messages);
	}, [chatId, reportRead]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setPartnerTyping(false);
		reactionSeqRef.current.clear();
		localReactionOpRef.current.clear();
		reactionQueueRef.current.clear();
		confirmedReactionsRef.current.clear();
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
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	useSocketEvent<{ chatId: string; messageId: string; reactions: MessageReaction[]; seq?: number }>('message_reaction', (e) => {
		if (e.chatId !== chatId) return;
		if (typeof e.seq === 'number') {
			const prevSeq = reactionSeqRef.current.get(e.messageId) ?? 0;
			if (e.seq <= prevSeq) return;
			reactionSeqRef.current.set(e.messageId, e.seq);
		}
		const nextReactions = e.reactions ?? [];
		confirmedReactionsRef.current.set(e.messageId, nextReactions);
		setMessages((prev) => prev.map((m) => (m._id === e.messageId ? { ...m, reactions: nextReactions } : m)));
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

	const toggleReaction = useCallback(
		(messageId: string, emoji: ReactionEmoji) => {
			if (!me) return;
			const target = messagesRef.current.find((m) => m._id === messageId);
			if (!target || target.status === 'sending' || target.status === 'failed') return;

			const currentEmoji = getUserReaction(target.reactions, me);
			const nextEmoji = currentEmoji === emoji ? null : emoji;
			if (!confirmedReactionsRef.current.has(messageId)) {
				confirmedReactionsRef.current.set(messageId, target.reactions ?? []);
			}

			const opId = (localReactionOpRef.current.get(messageId) ?? 0) + 1;
			localReactionOpRef.current.set(messageId, opId);

			const optimistic = applyOptimisticReaction(target.reactions, me, nextEmoji);
			setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: optimistic } : m)));

			const prevChain = reactionQueueRef.current.get(messageId) ?? Promise.resolve();
			const task = prevChain
				.catch(() => {})
				.then(async () => {
					try {
						const { data } = nextEmoji
							? currentEmoji
								? await api.put(`/messages/${messageId}/reactions`, { emoji: nextEmoji })
								: await api.post(`/messages/${messageId}/reactions`, { emoji: nextEmoji })
							: await api.delete(`/messages/${messageId}/reactions`);
						const serverReactions: MessageReaction[] = data.reactions ?? [];
						const prevSeq = reactionSeqRef.current.get(messageId) ?? 0;
						if (typeof data.seq !== 'number' || data.seq >= prevSeq) {
							if (typeof data.seq === 'number') reactionSeqRef.current.set(messageId, data.seq);
							confirmedReactionsRef.current.set(messageId, serverReactions);
							if (localReactionOpRef.current.get(messageId) === opId) {
								setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: serverReactions } : m)));
							}
						}
					} catch (err) {
						if (localReactionOpRef.current.get(messageId) === opId) {
							const fallback = confirmedReactionsRef.current.get(messageId) ?? [];
							setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: fallback } : m)));
							toast.error(errorMessage(err, 'Could not update reaction'));
						}
					}
				});
			reactionQueueRef.current.set(messageId, task);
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

	return { messages, uploads, loading, error, partnerTyping, send, sendFiles, retry, toggleReaction, notifyTyping };
};
