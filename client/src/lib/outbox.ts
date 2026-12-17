export interface PendingText {
	id: string;
	userId: string;
	chatId: string;
	content: string;
	createdAt: string;
	failed?: boolean;
}

export type StoredText = PendingText & { sequence: number };

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open('vedaz-offline-outbox', 1);
		request.onupgradeneeded = () => {
			const store = request.result.createObjectStore('messages', { keyPath: 'sequence', autoIncrement: true });
			store.createIndex('byUser', 'userId');
			store.createIndex('byUserMessage', ['userId', 'id'], { unique: true });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

// Wait for commit. A successful request can still be rolled back by its transaction.
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
	const db = await openDatabase();
	try {
		return await new Promise<T>((resolve, reject) => {
			const tx = db.transaction('messages', mode);
			let result: T;
			tx.oncomplete = () => resolve(result);
			tx.onabort = () => reject(tx.error ?? new Error('Outbox transaction aborted'));
			run(tx.objectStore('messages'), (value) => { result = value; });
		});
	} finally {
		db.close();
	}
}

export function enqueue(text: PendingText) {
	return transaction<void>('readwrite', (store) => { store.add(text); });
}

export function listPending(userId: string) {
	return transaction<StoredText[]>('readonly', (store, done) => {
		// Equal index keys are returned in primary key (sequence) order.
		const request = store.index('byUser').getAll(userId);
		request.onsuccess = () => done(request.result);
	});
}

export function updatePending(userId: string, id: string, action: 'remove' | 'retry' | 'fail') {
	return transaction<void>('readwrite', (store) => {
		const request = store.index('byUserMessage').get([userId, id]);
		request.onsuccess = () => {
			const row: StoredText | undefined = request.result;
			if (!row) return;
			if (action === 'remove') store.delete(row.sequence);
			else store.put({ ...row, failed: action === 'fail' });
		};
	});
}
