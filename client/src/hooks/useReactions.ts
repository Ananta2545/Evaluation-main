import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, ReactionState } from '~/types';
import { newerReactions, withReaction } from '~/utils/reactions';

const REACT_TIMEOUT_MS = 10_000;

type ReactionEvent = ReactionState & { chatId: string; messageId: string };

/**
 * Live reactions for the open chat. My choice shows at once as an overlay on top of what the server said;
 * the overlay is dropped when the server answers, so a failure falls back to the truth by itself.
 */
export const useReactions = (chatId: string, me: string, messages: Message[], setMessages: Dispatch<SetStateAction<Message[]>>) => {
	const { socket } = useSocket();
	const [pending, setPending] = useState<Record<string, string | null>>({});
	const latestRequest = useRef(new Map<string, number>());
	const requestCount = useRef(0);

	useSocketEvent<ReactionEvent>('messageReaction', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => prev.map((m) => (m._id === e.messageId ? { ...m, ...newerReactions(m, e) } : m)));
	});

	const react = useCallback(
		(messageId: string, emoji: string | null) => {
			if (!socket) return void toast.error('You are offline. Try again in a moment.');
			const request = ++requestCount.current;
			latestRequest.current.set(messageId, request);
			setPending((prev) => ({ ...prev, [messageId]: emoji }));
			socket.timeout(REACT_TIMEOUT_MS).emit('reactToMessage', { chatId, messageId, emoji }, (err: Error | null, res?: { ok: boolean; error?: string }) => {
				// A newer tap on this message is still on its way: let that one decide
				if (latestRequest.current.get(messageId) !== request) return;
				setPending(({ [messageId]: _done, ...rest }) => rest);
				if (err || !res?.ok) toast.error(res?.error || 'Could not save the reaction');
			});
		},
		[socket, chatId]
	);

	const shown = useMemo(
		() => messages.map((m) => (m._id in pending ? { ...m, reactions: withReaction(m.reactions, me, pending[m._id]) } : m)),
		[messages, pending, me]
	);

	return { messages: shown, react };
};
