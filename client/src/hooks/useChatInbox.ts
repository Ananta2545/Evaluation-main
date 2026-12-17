import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { ChatSummary, Message, MessageStatus } from '~/types';
import { listOutbox, subscribeOutbox, type OutboxItem } from '~/utils/outbox';

export const INBOX_KEY = ['chats'];

const inboxCacheKey = (userId: string) => `vedaz-chat-inbox:${userId}`;

const readCachedInbox = (userId: string): ChatSummary[] | undefined => {
	try {
		const raw = localStorage.getItem(inboxCacheKey(userId));
		return raw ? (JSON.parse(raw) as ChatSummary[]) : undefined;
	} catch {
		return undefined;
	}
};

const writeCachedInbox = (userId: string, chats: ChatSummary[]) => {
	try {
		localStorage.setItem(inboxCacheKey(userId), JSON.stringify(chats));
	} catch {
		/* storage unavailable */
	}
};

const byLatest = (a: ChatSummary, b: ChatSummary) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
const isVisible = () => document.visibilityState === 'visible';

/**
 * The chat list: every chat with its last message and unread count, kept up to date by the live socket events.
 * Caches chats per user so reloading while offline keeps chats accessible, and overlays pending outbox messages
 * so previews update immediately even without a connection.
 */
export const useChatInbox = (openChatId?: string) => {
	const { user } = useAuth();
	const { socket, connected } = useSocket();
	const queryClient = useQueryClient();
	const openRef = useRef(openChatId);
	openRef.current = openChatId;
	const userId = user?._id ?? '';
	const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);

	const query = useQuery({
		queryKey: INBOX_KEY,
		queryFn: async () => {
			const chats = (await api.get('/chats')).data.chats as ChatSummary[];
			if (userId) writeCachedInbox(userId, chats);
			return chats;
		},
		initialData: () => (userId ? readCachedInbox(userId) : undefined),
		initialDataUpdatedAt: 0,
		enabled: !!user,
		refetchOnWindowFocus: false,
	});

	// Refresh inbox when coming back online
	useEffect(() => {
		if (connected && user) void queryClient.invalidateQueries({ queryKey: INBOX_KEY });
	}, [connected, user, queryClient]);

	// Keep pending outbox items synced so the chat list preview reflects queued offline messages
	useEffect(() => {
		let active = true;
		if (!userId) {
			setOutboxItems([]);
			return;
		}
		const sync = () => {
			void listOutbox(userId).then((items) => {
				if (active) setOutboxItems(items);
			});
		};
		sync();
		const unsubscribe = subscribeOutbox(sync);
		return () => {
			active = false;
			unsubscribe();
		};
	}, [userId]);

	const update = useCallback(
		(fn: (chats: ChatSummary[]) => ChatSummary[]) =>
			queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev) => {
				const next = fn(prev ?? []);
				if (userId) writeCachedInbox(userId, next);
				return next;
			}),
		[queryClient, userId]
	);

	/** A chat's unread badge goes away (the chat was opened) */
	const clearUnread = useCallback((chatId: string) => update((chats) => chats.map((c) => (c._id === chatId && c.unreadCount ? { ...c, unreadCount: 0 } : c))), [update]);

	const applyMessage = useCallback(
		(msg: Message, mine: boolean) => {
			const known = (queryClient.getQueryData<ChatSummary[]>(INBOX_KEY) ?? []).some((c) => c._id === msg.chat);
			if (!known) {
				// someone started a new chat with me
				queryClient.invalidateQueries({ queryKey: INBOX_KEY });
				return;
			}
			const looking = openRef.current === msg.chat && isVisible();
			update((chats) =>
				chats
					.map((c) =>
						c._id !== msg.chat
							? c
							: {
									...c,
									lastActivityAt: msg.createdAt,
									lastMessage: { _id: msg._id, content: msg.content, hasAttachments: !!msg.attachments?.length, senderId: msg.sender, status: msg.status, createdAt: msg.createdAt },
									unreadCount: mine || looking ? c.unreadCount : (c.unreadCount || 0) + 1,
								}
					)
					.sort(byLatest)
			);
		},
		[queryClient, update]
	);

	useSocketEvent<Message>('messageSent', (msg) => applyMessage(msg, true));

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		applyMessage(msg, false);
		const looking = openRef.current === msg.chat && isVisible();
		socket?.emit(looking ? 'messages_read' : 'message_delivered', { chatId: msg.chat, messageIds: [msg._id] });
	});

	// ticks of my last message in a chat changed
	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', ({ chatId, messageIds, status }) =>
		update((chats) =>
			chats.map((c) => (c._id === chatId && c.lastMessage?._id && messageIds.includes(c.lastMessage._id) ? { ...c, lastMessage: { ...c.lastMessage, status } } : c))
		)
	);

	// keep cached partner online flag in sync with live presence events
	useSocketEvent<{ userId: string; online: boolean }>('isOnline', ({ userId: id, online }) =>
		update((chats) => chats.map((c) => (c.partner?._id === id ? { ...c, partner: { ...c.partner, online } } : c)))
	);

	// the chat on screen has no unread messages
	useEffect(() => {
		if (openChatId) clearUnread(openChatId);
	}, [openChatId, query.data, clearUnread]);

	// Overlay latest queued outbox message per chat onto the inbox preview
	const chats = useMemo(() => {
		const base = query.data ?? [];
		if (!outboxItems.length) return base;
		const latestByChat = new Map<string, OutboxItem>();
		for (const item of outboxItems) latestByChat.set(item.chatId, item);
		return base
			.map((chat) => {
				const pending = latestByChat.get(chat._id);
				if (!pending) return chat;
				const currentMs = new Date(chat.lastActivityAt).getTime() || 0;
				const pendingMs = new Date(pending.createdAt).getTime() || 0;
				if (pendingMs < currentMs && chat.lastMessage) return chat;
				return {
					...chat,
					lastActivityAt: pending.createdAt,
					lastMessage: {
						_id: pending._id,
						content: pending.content,
						hasAttachments: !!pending.files?.length,
						senderId: pending.userId,
						status: pending.status,
						createdAt: pending.createdAt,
					},
				};
			})
			.sort(byLatest);
	}, [query.data, outboxItems]);

	return { chats, loading: query.isLoading, error: query.error, clearUnread };
};
