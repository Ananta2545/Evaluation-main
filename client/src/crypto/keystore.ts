import type { Identity } from '~/crypto/e2ee';

/**
 * Where this browser keeps a person's private key: IndexedDB, one record per account (several people can use one browser).
 * The key is extractable on purpose, so a recovery backup can be made later; a script running in the page could use the key
 * either way, so non-extractable would not stop it from reading messages. Logging out does not remove it: use "Log out and
 * remove keys" on shared computers (see docs/E2EE.md).
 */
const DB = 'vedaz-e2ee';
const STORE = 'identity';

const open = () =>
	new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

const run = async <T>(mode: IDBTransactionMode, task: (store: IDBObjectStore) => IDBRequest<T>) => {
	const db = await open();
	try {
		return await new Promise<T>((resolve, reject) => {
			const req = task(db.transaction(STORE, mode).objectStore(STORE));
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
		});
	} finally {
		db.close();
	}
};

export const loadIdentity = async (userId: string): Promise<Identity | null> => (await run<Identity | undefined>('readonly', (s) => s.get(userId))) ?? null;
export const saveIdentity = (userId: string, identity: Identity) => run('readwrite', (s) => s.put(identity, userId));
export const deleteIdentity = (userId: string) => run('readwrite', (s) => s.delete(userId));

// ---- who I have seen: the first public key I saw for a person is remembered, and a different one is flagged
const pinsKey = (myId: string) => `vedaz-e2ee-pins:${myId}`;
export const loadPins = (myId: string): Record<string, string> => {
	try {
		return JSON.parse(localStorage.getItem(pinsKey(myId)) || '{}');
	} catch {
		return {};
	}
};
export const savePins = (myId: string, pins: Record<string, string>) => localStorage.setItem(pinsKey(myId), JSON.stringify(pins));
export const clearPins = (myId: string) => localStorage.removeItem(pinsKey(myId));
