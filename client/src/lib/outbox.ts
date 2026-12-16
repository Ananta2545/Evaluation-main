/**
 * Outbox for text messages, persisted in localStorage per user so queued messages survive reloads and offline periods.
 * Entries are kept in send order; each already has its final client-made `_id`.
 */
export interface OutboxEntry {
	_id: string;
	chatId: string;
	content: string;
	createdAt: string;
	/** Set only when the server explicitly refused the message (a lost connection stays "sending"). */
	failed?: boolean;
}

const PREFIX = 'vedaz-chat-outbox:';
export const OUTBOX_CHANGE_EVENT = 'vedaz-chat-outbox-change';

const keyOf = (userId: string) => `${PREFIX}${userId}`;

const isEntry = (value: unknown): value is OutboxEntry => {
	if (!value || typeof value !== 'object') return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry._id === 'string' &&
		typeof entry.chatId === 'string' &&
		typeof entry.content === 'string' &&
		typeof entry.createdAt === 'string'
	);
};

const save = (userId: string, entries: OutboxEntry[]) => {
	try {
		if (entries.length) localStorage.setItem(keyOf(userId), JSON.stringify(entries));
		else localStorage.removeItem(keyOf(userId));
	} catch {
		// Storage can be disabled or full; don't crash the chat because of it.
	}
	window.dispatchEvent(new Event(OUTBOX_CHANGE_EVENT));
};

export const readOutbox = (userId: string): OutboxEntry[] => {
	if (!userId) return [];
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(keyOf(userId)) || '[]');
		return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
	} catch {
		return [];
	}
};

/** Adds a message to the back of the queue. Adding the same id twice is a no-op. */
export const enqueueOutbox = (userId: string, entry: OutboxEntry) => {
	const entries = readOutbox(userId);
	if (entries.some((e) => e._id === entry._id)) return;
	save(userId, [...entries, entry]);
};

export const removeOutboxEntry = (userId: string, id: string) => {
	const entries = readOutbox(userId);
	const next = entries.filter((e) => e._id !== id);
	if (next.length !== entries.length) save(userId, next);
};

export const setOutboxFailed = (userId: string, id: string, failed: boolean) => {
	const entries = readOutbox(userId);
	let changed = false;
	const next = entries.map((entry) => {
		if (entry._id !== id || !!entry.failed === failed) return entry;
		changed = true;
		if (failed) return { ...entry, failed: true };
		return { _id: entry._id, chatId: entry.chatId, content: entry.content, createdAt: entry.createdAt };
	});
	if (changed) save(userId, next);
};
