export interface OutboxMessage {
	_id: string;
	chatId: string;
	text: string;
	replyTo: string | null;
	createdAt: string;
	queuedAt: number;
}

const DB_NAME = 'vedaz-chat-outbox';
const STORE_NAME = 'messages';
let lastQueueOrder = 0;

export const nextQueueOrder = () => {
	const now = typeof performance === 'undefined' ? Date.now() : performance.timeOrigin + performance.now();
	lastQueueOrder = Math.max(now, lastQueueOrder + 0.001);
	return lastQueueOrder;
};

const openOutbox = () => new Promise<IDBDatabase>((resolve, reject) => {
	if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is unavailable'));
	const request = indexedDB.open(DB_NAME, 1);
	request.onupgradeneeded = () => {
		const db = request.result;
		if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: '_id' });
	};
	request.onsuccess = () => resolve(request.result);
	request.onerror = () => reject(request.error || new Error('Could not open message outbox'));
});

const withStore = async <T,>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) => {
	const db = await openOutbox();
	return new Promise<T>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, mode);
		const request = run(tx.objectStore(STORE_NAME));
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error || new Error('Outbox operation failed'));
		tx.oncomplete = () => db.close();
		tx.onerror = () => { db.close(); reject(tx.error || new Error('Outbox transaction failed')); };
	});
};

export const saveOutboxMessage = (message: OutboxMessage) => withStore('readwrite', (store) => store.put(message));
export const removeOutboxMessage = (id: string) => withStore('readwrite', (store) => store.delete(id));
export const readOutboxMessages = () => withStore('readonly', (store) => store.getAll() as IDBRequest<OutboxMessage[]>);

