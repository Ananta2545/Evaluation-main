
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;
const PAGE_SIZE = 50;

type Pending = { text: string };

export const useConversation = (chatId: string) => {
    const { user } = useAuth();
    const { socket } = useSocket();

    const [messages, setMessages] = useState<Message[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [partnerTyping, setPartnerTyping] = useState(false);

    // Older messages pagination
    const [hasMore, setHasMore] = useState(true);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const olderLoadingRef = useRef(false);

    const pending = useRef(new Map<string, Pending>());
    const typingTimer = useRef<ReturnType<typeof setTimeout>>();
    const messagesRef = useRef<Message[]>([]);
    messagesRef.current = messages;

    const me = user?._id ?? '';

    const setStatus = useCallback(
        (id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
            setMessages((prev) =>
                prev.map((m) =>
                    m._id === id && (!onlyIf || onlyIf.includes(m.status))
                        ? { ...m, status }
                        : m
                )
            );
        },
        []
    );

    // Report messages as read
    const reportRead = useCallback(
        (list: Message[]) => {
            const ids = list
                .filter((m) => m.sender !== me && m.status !== 'read')
                .map((m) => m._id);

            if (
                ids.length &&
                socket &&
                document.visibilityState === 'visible'
            ) {
                socket.emit('messages_read', {
                    chatId,
                    messageIds: ids,
                });
            }
        },
        [socket, chatId, me]
    );

    // Load latest 50 messages
    const load = useCallback(async () => {
        const { data } = await api.get(
            `/messages/${chatId}?limit=${PAGE_SIZE}`
        );

        setMessages((prev) =>
            mergeMessages(
                data.messages as Message[],
                prev.filter(
                    (m) =>
                        m.status === 'sending' ||
                        m.status === 'failed'
                )
            )
        );

        setHasMore(data.hasMore);
        reportRead(data.messages);
    }, [chatId, reportRead]);

    // Load older messages when user scrolls up
    const loadOlder = useCallback(async () => {
        if (
            olderLoadingRef.current ||
            !hasMore ||
            messages.length === 0
        ) {
            return;
        }

        olderLoadingRef.current = true;
        setLoadingOlder(true);

        try {
         const oldestMessage = messagesRef.current[0];

            const { data } = await api.get(
                `/messages/${chatId}?limit=${PAGE_SIZE}&before=${encodeURIComponent(oldestMessage._id)}`
            );

            setMessages((prev) =>
                mergeMessages(data.messages as Message[], prev)
            );

            setHasMore(data.hasMore);
        } catch (err) {
            toast.error(
                errorMessage(err, 'Could not load older messages')
            );
        } finally {
            olderLoadingRef.current = false;
            setLoadingOlder(false);
        }
   }, [chatId, hasMore]);

    // Initial conversation load
    useEffect(() => {
        let cancelled = false;

        setLoading(true);
        setError(null);
        setMessages([]);
        setPartnerTyping(false);
        setHasMore(true);
        olderLoadingRef.current = false;
        setLoadingOlder(false);

        load()
            .catch(
                (err) =>
                    !cancelled &&
                    setError(
                        errorMessage(err, 'Could not load messages')
                    )
            )
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chatId, !!socket]);

    // Reload missed messages after reconnection
    useEffect(() => {
        if (!socket) return;

        const onReconnect = () => load().catch(() => {});

        socket.io.on('reconnect', onReconnect);

        return () => {
            socket.io.off('reconnect', onReconnect);
        };
    }, [socket, load]);

    // Mark messages read when returning to tab
    useEffect(() => {
        const onVisible = () => reportRead(messagesRef.current);

        document.addEventListener('visibilitychange', onVisible);

        return () => {
            document.removeEventListener(
                'visibilitychange',
                onVisible
            );
        };
    }, [reportRead]);

    // Message sent confirmation
    useSocketEvent<Message>('messageSent', (msg) => {
        if (msg.chat !== chatId) return;

        pending.current.delete(msg._id);

        setMessages((prev) => mergeMessages(prev, [msg]));
    });

    // Receive new message
    useSocketEvent<Message>('newMessageReceived', (msg) => {
        if (msg.chat !== chatId) return;

        setMessages((prev) => mergeMessages(prev, [msg]));
        setPartnerTyping(false);
    });

    // Message delivery/read status
    useSocketEvent<{
        chatId: string;
        messageIds: string[];
        status: MessageStatus;
    }>('messages_status', (e) => {
        if (e.chatId !== chatId) return;

        setMessages((prev) =>
            mergeMessages(
                prev,
                prev
                    .filter((m) => e.messageIds.includes(m._id))
                    .map((m) => ({
                        ...m,
                        status: e.status,
                    }))
            )
        );
    });

    // Partner typing
    useSocketEvent<{
        chatId: string;
        senderId: string;
    }>('typing', (e) => {
        if (e.chatId !== chatId || e.senderId === me) return;

        setPartnerTyping(true);

        clearTimeout(typingTimer.current);

        typingTimer.current = setTimeout(
            () => setPartnerTyping(false),
            6000
        );
    });

    useSocketEvent<{ chatId: string }>('stopTyping', (e) => {
        if (e.chatId === chatId) {
            setPartnerTyping(false);
        }
    });

    useEffect(
        () => () => clearTimeout(typingTimer.current),
        []
    );

    // Send text message
    const emitText = useCallback(
        (id: string, text: string) => {
            if (!socket) {
                setStatus(id, 'failed');
                return;
            }

            socket
                .timeout(SEND_TIMEOUT_MS)
                .emit(
                    'newMessage',
                    { chatId, message: text, _id: id },
                    (err: Error | null, res?: { ok: boolean }) => {
                        if (err || !res?.ok) {
                            setStatus(id, 'failed', ['sending']);
                        }
                    }
                );
        },
        [socket, chatId, setStatus]
    );

    // File uploads and voice notes
    const [uploads, setUploads] = useState<
        { id: string; label: string }[]
    >([]);

    const sendFiles = useCallback(
        async (files: File[] | Blob, type: string) => {
            const list = Array.isArray(files) ? files : [files];

            if (!list.length) return;

            if (Array.isArray(files) && files.length > 5) {
                return toast.info(
                    `You can only send up to 5 ${type} at a time.`
                );
            }

            const form = new FormData();
            form.append('chatId', chatId);

            if (Array.isArray(files)) {
                files.forEach((f) => form.append('files', f));
            } else {
                const mime = (files.type || 'audio/webm').split(';')[0];

                const ext = mime.includes('mp4')
                    ? 'm4a'
                    : mime.includes('ogg')
                      ? 'ogg'
                      : mime.includes('wav')
                        ? 'wav'
                        : 'webm';

                form.append(
                    'files',
                    files,
                    `${type}_${Date.now()}.${ext}`
                );
            }

            const uploadId = `upload-${Date.now()}-${Math.random()
                .toString(36)
                .slice(2)}`;

            const label =
                type === 'audio'
                    ? 'voice message'
                    : `${list.length} ${type
                          .toLowerCase()
                          .replace(/s$/, '')}${list.length > 1 ? 's' : ''}`;

            setUploads((prev) => [
                ...prev,
                { id: uploadId, label },
            ]);

            try {
                const { data } = await api.post(
                    '/messages/attachments',
                    form,
                    { timeout: 120_000 }
                );

                setMessages((prev) =>
                    mergeMessages(prev, [data.message])
                );
            } catch (err) {
                toast.error(
                    errorMessage(err, `Failed to send ${type}`)
                );
            } finally {
                setUploads((prev) =>
                    prev.filter((u) => u.id !== uploadId)
                );
            }
        },
        [chatId]
    );

    // Send text with optimistic update
    const send = useCallback(
        (text: string) => {
            const content = text.trim();

            if (!content) return;

            const id = makeMessageId();

            setMessages((prev) =>
                mergeMessages(prev, [
                    {
                        _id: id,
                        chat: chatId,
                        sender: me,
                        content,
                        status: 'sending',
                        createdAt: new Date().toISOString(),
                    },
                ])
            );

            pending.current.set(id, { text: content });

            emitText(id, content);

            clearTimeout(typingTimer.current);

            socket?.emit('stopTyping', { chatId });
        },
        [chatId, me, socket, emitText]
    );

    // Retry failed message
    const retry = useCallback(
        (id: string) => {
            const p = pending.current.get(id);

            if (!p) return;

            setStatus(id, 'sending');
            emitText(id, p.text);
        },
        [setStatus, emitText]
    );

    // Typing notification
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

    useEffect(
        () => () => clearTimeout(stopTimer.current),
        [chatId]
    );

    return {
        messages,
        uploads,
        loading,
        error,
        partnerTyping,
        send,
        sendFiles,
        retry,
        notifyTyping,
        loadOlder,
        hasMore,
        loadingOlder,
    };
};
