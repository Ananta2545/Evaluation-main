import axios from 'axios';
import type { Socket } from 'socket.io-client';
import { api, errorMessage } from '~/lib/api';
import type { Message } from '~/types';

const DB_NAME = 'vedaz-chat-outbox';
const STORE = 'outbox';
const FALLBACK_KEY = 'vedaz-chat-outbox:fallback';
const SEND_TIMEOUT_MS = 10_000;

export interface OutboxFile {
	blob: Blob;
	name: string;
	type: string;
	kind: 'image' | 'video' | 'audio' | 'file';
}

export interface OutboxItem {
	_id: string;
	userId: string;
	chatId: string;
	content: string;
	createdAt: string;
	seq: number;
	status: 'sending' | 'failed';
	error?: string;
	files?: OutboxFile[];
}

interface NewMessageAck {
	ok: boolean;
	error?: string;
	permanent?: boolean;
	message?: Message;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let lastSeq = 0;
let channel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();
const activeFlushes = new Map<string, Promise<void>>();
const pendingRerun = new Set<string>();
const blobUrls = new WeakMap<Blob, string>();

const blobUrlOf = (blob: Blob) => {
	let url = blobUrls.get(blob);
	if (!url) {
		url = URL.createObjectURL(blob);
		blobUrls.set(blob, url);
	}
	return url;
};

const getChannel = (): BroadcastChannel | null => {
	if (typeof BroadcastChannel === 'undefined') return null;
	if (!channel) {
		channel = new BroadcastChannel(DB_NAME);
		channel.onmessage = () => listeners.forEach((fn) => fn());
	}
	return channel;
};

const notifyChanged = () => {
	listeners.forEach((fn) => fn());
	try {
		getChannel()?.postMessage('changed');
	} catch {
		/* best-effort cross-tab sync */
	}
};

/** Subscribe to outbox mutations from this tab or other tabs in the same browser. */
export const subscribeOutbox = (listener: () => void) => {
	getChannel();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
};

const openDb = (): Promise<IDBDatabase | null> => {
	if (typeof indexedDB === 'undefined') return Promise.resolve(null);
	if (!dbPromise) {
		dbPromise = new Promise((resolve) => {
			try {
				const req = indexedDB.open(DB_NAME, 1);
				req.onupgradeneeded = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains(STORE)) {
						db.createObjectStore(STORE, { keyPath: '_id' }).createIndex('by_user', 'userId', { unique: false });
					}
				};
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => resolve(null);
			} catch {
				resolve(null);
			}
		});
	}
	return dbPromise;
};

const withStore = async <T,>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void, fallback: () => T): Promise<T> => {
	const db = await openDb();
	if (!db) return fallback();
	return new Promise<T>((resolve) => {
		try {
			const tx = db.transaction(STORE, mode);
			const req = run(tx.objectStore(STORE));
			if (req) {
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => resolve(fallback());
			} else {
				tx.oncomplete = () => resolve(undefined as T);
				tx.onerror = () => resolve(fallback());
			}
		} catch {
			resolve(fallback());
		}
	});
};

const readFallback = (): OutboxItem[] => {
	try {
		return JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]') as OutboxItem[];
	} catch {
		return [];
	}
};

const writeFallback = (items: OutboxItem[]) => {
	try {
		// localStorage cannot serialize Blobs; only text items use the fallback store
		localStorage.setItem(FALLBACK_KEY, JSON.stringify(items.filter((i) => !i.files?.length)));
	} catch {
		/* storage quota exceeded */
	}
};

export const listOutbox = async (userId: string, chatId?: string): Promise<OutboxItem[]> => {
	const items = await withStore<OutboxItem[]>(
		'readonly',
		(store) => store.index('by_user').getAll(userId) as IDBRequest<OutboxItem[]>,
		() => readFallback().filter((i) => i.userId === userId)
	);
	return (chatId ? items.filter((i) => i.chatId === chatId) : items).sort((a, b) => a.seq - b.seq || a._id.localeCompare(b._id));
};

export const enqueueOutbox = async (input: Omit<OutboxItem, 'seq' | 'status'>): Promise<OutboxItem> => {
	lastSeq = Math.max(Date.now() * 1000, lastSeq + 1);
	const item: OutboxItem = { ...input, seq: lastSeq, status: 'sending' };
	await withStore(
		'readwrite',
		(store) => {
			store.put(item);
		},
		() => writeFallback([...readFallback().filter((i) => i._id !== item._id), item])
	);
	notifyChanged();
	return item;
};

export const updateOutboxStatus = async (id: string, status: 'sending' | 'failed', error?: string): Promise<void> => {
	await withStore(
		'readwrite',
		(store) => {
			const req = store.get(id);
			req.onsuccess = () => {
				if (req.result) store.put({ ...(req.result as OutboxItem), status, error });
			};
		},
		() => writeFallback(readFallback().map((i) => (i._id === id ? { ...i, status, error } : i)))
	);
	notifyChanged();
};

export const removeOutbox = async (id: string): Promise<void> => {
	await withStore(
		'readwrite',
		(store) => {
			store.delete(id);
		},
		() => writeFallback(readFallback().filter((i) => i._id !== id))
	);
	notifyChanged();
};

export const toOutboxMessage = (item: OutboxItem): Message => ({
	_id: item._id,
	chat: item.chatId,
	sender: item.userId,
	content: item.content,
	attachments: item.files?.map((f) => ({
		url: blobUrlOf(f.blob),
		name: f.name,
		kind: f.kind,
		mimetype: f.type,
		size: f.blob.size,
	})),
	status: item.status,
	createdAt: item.createdAt,
});

const isBrowserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

const emitText = (socket: Socket, item: OutboxItem): Promise<{ outcome: 'sent' | 'offline' | 'failed'; error?: string }> =>
	new Promise((resolve) => {
		let done = false;
		const finish = (res: { outcome: 'sent' | 'offline' | 'failed'; error?: string }) => {
			if (done) return;
			done = true;
			socket.off('disconnect', onDisconnect);
			resolve(res);
		};
		const onDisconnect = () => finish({ outcome: 'offline' });
		socket.once('disconnect', onDisconnect);

		socket
			.timeout(SEND_TIMEOUT_MS)
			.emit('newMessage', { chatId: item.chatId, message: item.content, _id: item._id }, (err: Error | null, res?: NewMessageAck) => {
				if (err) return finish({ outcome: !socket.connected || !isBrowserOnline() ? 'offline' : 'failed', error: 'Send timed out' });
				if (res?.ok) return finish({ outcome: 'sent' });
				finish({ outcome: 'failed', error: res?.error || 'Could not send the message' });
			});
	});

const uploadAttachments = async (item: OutboxItem): Promise<{ outcome: 'sent' | 'offline' | 'failed'; error?: string }> => {
	const form = new FormData();
	form.append('chatId', item.chatId);
	form.append('id', item._id);
	if (item.content) form.append('content', item.content);
	for (const f of item.files || []) form.append('files', f.blob, f.name);
	try {
		await api.post('/messages/attachments', form, { timeout: 120_000 });
		return { outcome: 'sent' };
	} catch (err) {
		if (!isBrowserOnline() || (axios.isAxiosError(err) && !err.response)) return { outcome: 'offline' };
		return { outcome: 'failed', error: errorMessage(err, 'Failed to upload attachment') };
	}
};

/**
 * Drains a user's queued "sending" messages (text and attachments) strictly in FIFO order.
 * Coordinates across multiple open tabs with Web Locks and halts cleanly if connectivity drops mid-flush.
 */
export const flushOutbox = (socket: Socket | null, userId: string): Promise<void> => {
	if (!socket?.connected || !userId || !isBrowserOnline()) return Promise.resolve();
	const existing = activeFlushes.get(userId);
	if (existing) {
		pendingRerun.add(userId);
		return existing;
	}

	const drain = async () => {
		const queue = (await listOutbox(userId)).filter((i) => i.status === 'sending');
		for (const item of queue) {
			if (!socket.connected || !isBrowserOnline()) break;
			const result = item.files?.length ? await uploadAttachments(item) : await emitText(socket, item);
			if (result.outcome === 'sent') await removeOutbox(item._id);
			else if (result.outcome === 'failed') await updateOutboxStatus(item._id, 'failed', result.error);
			else break;
		}
	};

	const run = (async () => {
		try {
			if (typeof navigator !== 'undefined' && navigator.locks?.request) {
				await navigator.locks.request(`vedaz-outbox:${userId}`, drain);
			} else {
				await drain();
			}
		} finally {
			activeFlushes.delete(userId);
			if (pendingRerun.delete(userId) && socket.connected && isBrowserOnline()) void flushOutbox(socket, userId);
		}
	})();

	activeFlushes.set(userId, run);
	return run;
};
