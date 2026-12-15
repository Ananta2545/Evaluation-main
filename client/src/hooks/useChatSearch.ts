import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useSocketEvent } from '~/context/SocketContext';
import { api, errorMessage } from '~/lib/api';
import type { Message } from '~/types';

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_PAGE_SIZE = 20;

interface SearchResponse {
	matches: Message[];
	total: number;
	hasMore: boolean;
}

/**
 * In-conversation search state: debounced query, paginated matches (newest first), and stepping.
 * Calls `onNavigate(messageId)` whenever the active match changes so the conversation can scroll or load around it.
 */
export const useChatSearch = (chatId: string, onNavigate: (messageId: string) => void) => {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const [matches, setMatches] = useState<Message[]>([]);
	const [total, setTotal] = useState(0);
	const [hasMore, setHasMore] = useState(false);
	const [activeIndex, setActiveIndex] = useState(-1);
	const [loading, setLoading] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);
	const onNavigateRef = useRef(onNavigate);
	onNavigateRef.current = onNavigate;

	const resetResults = useCallback(() => {
		abortRef.current?.abort();
		setMatches([]);
		setTotal(0);
		setHasMore(false);
		setActiveIndex(-1);
		setLoading(false);
		setLoadingMore(false);
		setError(null);
	}, []);

	const close = useCallback(() => {
		setOpen(false);
		setQuery('');
		resetResults();
	}, [resetResults]);

	// Reset search whenever the user switches to a different chat
	useEffect(() => {
		close();
	}, [chatId, close]);

	// Debounced initial search for the current query
	useEffect(() => {
		const q = query.trim();
		if (!open || !q) {
			resetResults();
			return;
		}
		setLoading(true);
		setError(null);
		const timer = setTimeout(async () => {
			abortRef.current?.abort();
			const controller = new AbortController();
			abortRef.current = controller;
			try {
				const { data } = await api.get<SearchResponse>(`/messages/${chatId}/search`, {
					params: { q, limit: SEARCH_PAGE_SIZE },
					signal: controller.signal,
				});
				setMatches(data.matches);
				setTotal(data.total);
				setHasMore(data.hasMore);
				if (data.matches.length > 0) {
					setActiveIndex(0);
					onNavigateRef.current(data.matches[0]._id);
				} else {
					setActiveIndex(-1);
				}
			} catch (err) {
				if (!axios.isCancel(err)) {
					setError(errorMessage(err, 'Search failed'));
					setMatches([]);
					setTotal(0);
					setHasMore(false);
					setActiveIndex(-1);
				}
			} finally {
				if (!controller.signal.aborted) setLoading(false);
			}
		}, SEARCH_DEBOUNCE_MS);

		return () => {
			clearTimeout(timer);
			abortRef.current?.abort();
		};
	}, [chatId, open, query, resetResults]);

	const stepOlder = useCallback(async () => {
		if (loading || loadingMore || activeIndex < 0) return;
		const nextIdx = activeIndex + 1;
		if (nextIdx < matches.length) {
			setActiveIndex(nextIdx);
			onNavigateRef.current(matches[nextIdx]._id);
			return;
		}
		if (!hasMore || matches.length === 0) return;
		const q = query.trim();
		if (!q) return;

		setLoadingMore(true);
		try {
			const before = matches[matches.length - 1]._id;
			const { data } = await api.get<SearchResponse>(`/messages/${chatId}/search`, {
				params: { q, limit: SEARCH_PAGE_SIZE, before },
			});
			const seen = new Set(matches.map((m) => m._id));
			const added = data.matches.filter((m) => !seen.has(m._id));
			const combined = [...matches, ...added];
			setMatches(combined);
			setHasMore(data.hasMore);
			if (nextIdx < combined.length) {
				setActiveIndex(nextIdx);
				onNavigateRef.current(combined[nextIdx]._id);
			}
		} catch (err) {
			setError(errorMessage(err, 'Could not load more matches'));
		} finally {
			setLoadingMore(false);
		}
	}, [activeIndex, chatId, hasMore, loading, loadingMore, matches, query]);

	const stepNewer = useCallback(() => {
		if (loading || loadingMore || activeIndex <= 0) return;
		const prevIdx = activeIndex - 1;
		setActiveIndex(prevIdx);
		onNavigateRef.current(matches[prevIdx]._id);
	}, [activeIndex, loading, loadingMore, matches]);

	// Keep active search results up to date if a matching message arrives live
	const onLiveMessage = useCallback(
		(msg: Message) => {
			const q = query.trim().toLowerCase();
			if (!open || !q || loading || msg.chat !== chatId) return;
			if (!msg.content?.toLowerCase().includes(q)) return;
			setMatches((prev) => {
				if (prev.some((m) => m._id === msg._id)) return prev;
				setTotal((t) => t + 1);
				setActiveIndex((idx) => (idx >= 0 ? idx + 1 : 0));
				return [msg, ...prev];
			});
		},
		[chatId, loading, open, query]
	);
	useSocketEvent<Message>('messageSent', onLiveMessage);
	useSocketEvent<Message>('newMessageReceived', onLiveMessage);

	const activeMatch = activeIndex >= 0 && activeIndex < matches.length ? matches[activeIndex] : null;
	const canStepOlder = activeIndex >= 0 && (activeIndex + 1 < matches.length || hasMore) && !loadingMore;
	const canStepNewer = activeIndex > 0 && !loadingMore;

	return {
		open,
		setOpen,
		close,
		query,
		setQuery,
		matches,
		total,
		activeIndex,
		activeMatch,
		loading,
		loadingMore,
		error,
		canStepOlder,
		canStepNewer,
		stepOlder,
		stepNewer,
	};
};
