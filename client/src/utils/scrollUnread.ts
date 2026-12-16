import type { Message } from '../types';

export const SCROLL_BOTTOM_THRESHOLD_PX = 120;

export interface ScrollMetrics {
	scrollHeight: number;
	scrollTop: number;
	clientHeight: number;
}

export interface UnreadTrackerState {
	initialized: boolean;
	seenIds: Set<string>;
	earliestPersistedTimestamp: number;
	unreadCount: number;
}

export interface ReconcileResult {
	state: UnreadTrackerState;
	isInitialBatch: boolean;
	hasNewOwnMessage: boolean;
	newPartnerCount: number;
}

const timeOf = (m: Message) => {
	const ts = new Date(m.createdAt).getTime();
	return Number.isFinite(ts) ? ts : 0;
};

const isPersisted = (m: Message) => m.status !== 'sending' && m.status !== 'failed';

/** Whether the scroll container actually overflows vertically (ignoring 1px subpixel rounding). */
export const isOverflowing = ({ scrollHeight, clientHeight }: Pick<ScrollMetrics, 'scrollHeight' | 'clientHeight'>) =>
	scrollHeight - clientHeight > 1;

/** Whether the reader is within the near-bottom auto-scroll threshold. */
export const isNearBottom = ({ scrollHeight, scrollTop, clientHeight }: ScrollMetrics, threshold = SCROLL_BOTTOM_THRESHOLD_PX) =>
	scrollHeight - scrollTop - clientHeight < threshold;

/** Formats the floating badge count, capping above 99 just like the chat list unread badge. */
export const formatUnreadBadge = (count: number) => (count > 99 ? '99+' : String(count));

export const createUnreadTrackerState = (): UnreadTrackerState => ({
	initialized: false,
	seenIds: new Set(),
	earliestPersistedTimestamp: 0,
	unreadCount: 0,
});

export const resetUnreadCount = (state: UnreadTrackerState): UnreadTrackerState =>
	state.unreadCount === 0 ? state : { ...state, unreadCount: 0 };

/**
 * Reconciles the latest message list against previously seen message IDs so only genuinely new incoming
 * messages from the partner increment the unread-below counter when the reader is scrolled up.
 */
export const reconcileMessages = (
	state: UnreadTrackerState,
	nextMessages: Message[],
	options: { loading: boolean; currentUserId: string; atBottom: boolean }
): ReconcileResult => {
	const { loading, currentUserId, atBottom } = options;

	if (loading) {
		return {
			state: state.initialized ? createUnreadTrackerState() : state,
			isInitialBatch: false,
			hasNewOwnMessage: false,
			newPartnerCount: 0,
		};
	}

	if (!state.initialized) {
		const seenIds = new Set<string>();
		let earliestPersistedTimestamp = 0;
		for (const m of nextMessages) {
			if (!m?._id) continue;
			seenIds.add(String(m._id));
			if (isPersisted(m)) {
				const ts = timeOf(m);
				if (ts > 0 && (earliestPersistedTimestamp === 0 || ts < earliestPersistedTimestamp)) {
					earliestPersistedTimestamp = ts;
				}
			}
		}
		return {
			state: {
				initialized: true,
				seenIds,
				earliestPersistedTimestamp,
				unreadCount: 0,
			},
			isInitialBatch: true,
			hasNewOwnMessage: false,
			newPartnerCount: 0,
		};
	}

	let firstKnownIdx = -1;
	for (let i = 0; i < nextMessages.length; i++) {
		const id = nextMessages[i]?._id;
		if (id && state.seenIds.has(String(id))) {
			firstKnownIdx = i;
			break;
		}
	}

	let hasNewOwnMessage = false;
	let newPartnerCount = 0;
	const nextSeenIds = new Set(state.seenIds);
	let nextEarliestPersisted = state.earliestPersistedTimestamp;

	for (let i = 0; i < nextMessages.length; i++) {
		const m = nextMessages[i];
		if (!m?._id) continue;
		const id = String(m._id);

		if (isPersisted(m)) {
			const ts = timeOf(m);
			if (ts > 0 && (nextEarliestPersisted === 0 || ts < nextEarliestPersisted)) {
				nextEarliestPersisted = ts;
			}
		}

		if (state.seenIds.has(id)) continue;
		nextSeenIds.add(id);

		if (currentUserId && m.sender === currentUserId) {
			hasNewOwnMessage = true;
			continue;
		}

		// Ignore historical pages prepended strictly before the earliest known persisted message
		const isOlderPrepend =
			firstKnownIdx !== -1 &&
			i < firstKnownIdx &&
			state.earliestPersistedTimestamp > 0 &&
			timeOf(m) < state.earliestPersistedTimestamp;

		if (!isOlderPrepend) {
			newPartnerCount += 1;
		}
	}

	const unreadCount = atBottom || hasNewOwnMessage ? 0 : state.unreadCount + newPartnerCount;

	return {
		state: {
			initialized: true,
			seenIds: nextSeenIds,
			earliestPersistedTimestamp: nextEarliestPersisted,
			unreadCount,
		},
		isInitialBatch: false,
		hasNewOwnMessage,
		newPartnerCount,
	};
};
