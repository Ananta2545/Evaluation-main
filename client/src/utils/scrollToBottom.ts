/**
 * Helpers for the scroll-to-bottom button (assignment A2).
 *
 * The conversation view already followed new messages only while the reader was
 * near the bottom. These pure functions make that rule explicit and testable:
 * how close counts as "at the bottom", and which of the messages that just
 * appeared are genuinely new incoming ones (never the reader's own, and never
 * a status update to a message that was already on screen).
 */

/** Within this many pixels of the end, the reader counts as "at the bottom". */
export const NEAR_BOTTOM_THRESHOLD_PX = 120;

export interface ScrollMetrics {
	scrollHeight: number;
	scrollTop: number;
	clientHeight: number;
}

/** True when the reader is close enough to the end that new messages should be followed. */
export const isNearBottom = (metrics: ScrollMetrics, thresholdPx: number = NEAR_BOTTOM_THRESHOLD_PX): boolean =>
	metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight < thresholdPx;

export interface NewMessagesSummary {
	/** Messages from the other person that were not on screen before. */
	incoming: number;
	/** Whether one of the reader's own messages just appeared (sent here or on another device). */
	own: boolean;
}

/**
 * Compares the messages now on screen with the ids seen before.
 * A message whose id was already seen (for example a tick changing from
 * "sent" to "read") is not new, and the reader's own messages are reported
 * separately so they can scroll the view down instead of raising the count.
 */
export const summarizeNewMessages = (
	seenIds: ReadonlySet<string>,
	messages: readonly { _id: string; sender: string }[],
	myId: string | undefined
): NewMessagesSummary => {
	let incoming = 0;
	let own = false;
	for (const message of messages) {
		if (seenIds.has(message._id)) continue;
		if (message.sender === myId) own = true;
		else incoming += 1;
	}
	return { incoming, own };
};

/** Badge text for the button: exact up to 99, then "99+" so the badge stays round. */
export const formatNewMessageCount = (count: number): string => (count > 99 ? '99+' : String(count));
