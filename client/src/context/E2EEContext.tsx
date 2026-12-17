import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { decryptText, encryptText, fingerprint, generateChatKey, generateIdentity, makeBackup, restoreBackup, unwrapChatKey, wrapChatKey, type Envelope, type Identity, type KeyBackup } from '~/crypto/e2ee';
import { clearPins, deleteIdentity, loadIdentity, loadPins, saveIdentity, savePins } from '~/crypto/keystore';
import { api } from '~/lib/api';
import type { ChatSummary } from '~/types';

/**
 * End-to-end encryption in the app: this person's identity (create, restore, reset, back up) and the key of every chat.
 * The protocol and what it does and doesn't protect are in docs/E2EE.md.
 */

export type IdentityStatus = 'loading' | 'setup' | 'restore' | 'ready' | 'error';

interface ChatKeysResponse {
	keyEpoch: number;
	needsRotation: boolean;
	mine: { epoch: number; wrappedBy: string; wrapperKey: string; iv: string; wrapped: string }[];
	members: { userId: string; publicKey: string | null }[];
	missing: string[];
}

/** What this app knows about one chat's keys */
export interface ChatKeyState {
	epoch: number;
	needsRotation: boolean;
	keys: Map<number, CryptoKey>;
	/** epochs whose key was wrapped for me but would not open */
	locked: Set<number>;
	/** security code of each member, by user id */
	fingerprints: Record<string, string>;
	/** people whose key is not the one I first saw: nothing is shared with them until I accept it */
	changed: string[];
	loaded: boolean;
}

export type ChatKeysStatus = 'loading' | 'ready' | 'blocked';

const isReady = (s?: ChatKeyState) => !!s && s.loaded && s.epoch > 0 && !s.needsRotation && s.keys.has(s.epoch);

/** The reason a chat cannot be used right now, in words for the person */
export const blockedReason = (s?: ChatKeyState) => {
	if (!s?.loaded) return null;
	if (s.changed.length && !isReady(s)) return 'changed';
	if (isReady(s)) return null;
	return s.epoch === 0 || s.needsRotation ? 'setting-up' : 'waiting';
};

export class LockedError extends Error {
	constructor() {
		super('This message cannot be decrypted on this device');
	}
}

// Texts I have already opened (or written), by message id: a message is opened once, and what I send shows at once
const plain = new Map<string, string>();
export const rememberPlain = (id: string, text: string) => plain.set(id, text);

interface E2EEValue {
	status: IdentityStatus;
	/** the server holds an encrypted backup of my key */
	hasBackup: boolean;
	/** status `restore`: a backup exists, so a passphrase can restore the key (otherwise only a reset is possible) */
	canRestore: boolean;
	error: string | null;
	/** bumps whenever any chat's keys change: lets hooks re-try opening messages */
	version: number;
	setup: (passphrase: string | null) => Promise<void>;
	/** false when the passphrase is wrong */
	restore: (passphrase: string) => Promise<boolean>;
	reset: (passphrase: string | null) => Promise<void>;
	backUp: (passphrase: string) => Promise<void>;
	forgetKeys: () => Promise<void>;
	myFingerprint: string | null;
	chatState: (chatId: string) => ChatKeyState | undefined;
	syncChat: (chatId: string, mutate?: boolean) => Promise<ChatKeyState>;
	encrypt: (chatId: string, messageId: string, text: string) => Promise<Envelope>;
	decrypt: (chatId: string, message: { id: string; sender: string; enc: Envelope }) => Promise<string>;
	acceptChange: (chatId: string, userId: string) => Promise<void>;
}

const E2EEContext = createContext<E2EEValue | null>(null);

export const E2EEProvider = ({ children }: { children: ReactNode }) => {
	const { user } = useAuth();
	const me = user?._id ?? '';
	const [status, setStatus] = useState<IdentityStatus>('loading');
	const [error, setError] = useState<string | null>(null);
	const [hasBackup, setHasBackup] = useState(false);
	const [canRestore, setCanRestore] = useState(false);
	const [myFingerprint, setMyFingerprint] = useState<string | null>(null);
	const [version, setVersion] = useState(0);
	const identity = useRef<Identity | null>(null);
	const serverBackup = useRef<{ publicKey: string; backup: KeyBackup } | null>(null);
	const states = useRef(new Map<string, ChatKeyState>());
	const locks = useRef(new Map<string, Promise<unknown>>());
	const pins = useRef<Record<string, string>>({});
	const bump = () => setVersion((v) => v + 1);

	// ---- my identity ----
	const adopt = useCallback(async (next: Identity, backup: boolean) => {
		identity.current = next;
		await saveIdentity(me, next);
		states.current.clear();
		setHasBackup(backup);
		setMyFingerprint(await fingerprint(next.publicKey));
		setStatus('ready');
		bump();
	}, [me]);

	useEffect(() => {
		if (!me) return;
		let cancelled = false;
		(async () => {
			setStatus('loading');
			setError(null);
			pins.current = loadPins(me);
			try {
				const [local, { data: remote }] = await Promise.all([loadIdentity(me), api.get<{ publicKey: string | null; backup: KeyBackup | null }>('/keys/me')]);
				if (cancelled) return;
				serverBackup.current = remote.publicKey && remote.backup ? { publicKey: remote.publicKey, backup: remote.backup } : null;
				setCanRestore(!!serverBackup.current);
				if (local && local.publicKey === remote.publicKey) return void (await adopt(local, !!remote.backup));
				if (local && !remote.publicKey) {
					// the server has no key for me (new database): publish the one I have
					await api.put('/keys/me', { publicKey: local.publicKey });
					return void (await adopt(local, false));
				}
				// no key on this device, or the key here is out of date (I reset keys on another device)
				setStatus(remote.publicKey ? 'restore' : 'setup');
			} catch {
				if (!cancelled) {
					setError('Could not set up encryption. Check your connection and reload.');
					setStatus('error');
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [me, adopt]);

	const setup = useCallback(
		async (passphrase: string | null) => {
			const next = await generateIdentity();
			const backup = passphrase ? await makeBackup(next, me, passphrase) : undefined;
			await api.put('/keys/me', { publicKey: next.publicKey, backup });
			await adopt(next, !!backup);
		},
		[me, adopt]
	);

	const restore = useCallback(
		async (passphrase: string) => {
			const remote = serverBackup.current;
			if (!remote) return false;
			try {
				await adopt(await restoreBackup(remote.backup, me, passphrase, remote.publicKey), true);
				return true;
			} catch {
				return false; // wrong passphrase
			}
		},
		[me, adopt]
	);

	// "I lost my key": a new one replaces it. Messages under the old key stay closed; the other members share the current chat keys.
	const reset = useCallback(
		async (passphrase: string | null) => {
			const next = await generateIdentity();
			const backup = passphrase ? await makeBackup(next, me, passphrase) : undefined;
			await api.put('/keys/me', { publicKey: next.publicKey, backup, reset: true });
			plain.clear();
			await adopt(next, !!backup);
		},
		[me, adopt]
	);

	const backUp = useCallback(
		async (passphrase: string) => {
			if (!identity.current) return;
			await api.put('/keys/me/backup', { backup: await makeBackup(identity.current, me, passphrase) });
			setHasBackup(true);
		},
		[me]
	);

	const forgetKeys = useCallback(async () => {
		await deleteIdentity(me);
		clearPins(me);
		plain.clear();
	}, [me]);

	// ---- the key of each chat ----
	const doSync = useCallback(
		async (chatId: string, mutate: boolean): Promise<ChatKeyState> => {
			const id = identity.current;
			if (!id) throw new Error('No encryption key');
			const state = states.current.get(chatId) ?? { epoch: 0, needsRotation: false, keys: new Map(), locked: new Set(), fingerprints: {}, changed: [], loaded: false };
			states.current.set(chatId, state);

			for (let attempt = 0; attempt < 3; attempt++) {
				const { data: st } = await api.get<ChatKeysResponse>(`/chats/${chatId}/keys`);
				const publicOf = Object.fromEntries(st.members.map((m) => [m.userId, m.publicKey]));

				// Trust on first use: the first key I see for a person is remembered; a different one later is flagged
				const fingerprints: Record<string, string> = {};
				const changed: string[] = [];
				let pinned = false;
				for (const m of st.members) {
					if (!m.publicKey) continue;
					const fp = await fingerprint(m.publicKey);
					fingerprints[m.userId] = fp;
					if (!pins.current[m.userId]) {
						pins.current[m.userId] = fp;
						pinned = true;
					} else if (pins.current[m.userId] !== fp) changed.push(m.userId);
				}
				if (pinned) savePins(me, pins.current);
				Object.assign(state, { epoch: st.keyEpoch, needsRotation: st.needsRotation, fingerprints, changed, loaded: true });

				// a new chat, or people joined or left: make a new key and wrap it for every member
				if (mutate && (st.keyEpoch === 0 || st.needsRotation)) {
					if (changed.length || st.members.some((m) => !m.publicKey)) break; // not safe to share with everyone; the UI says why
					const epoch = st.keyEpoch + 1;
					const chatKey = await generateChatKey();
					const keys = await Promise.all(st.members.map(async (m) => ({ user: m.userId, ...(await wrapChatKey(id, me, m.userId, m.publicKey!, chatId, epoch, chatKey)) })));
					try {
						await api.post(`/chats/${chatId}/keys`, { epoch, keys });
					} catch (err) {
						if ((err as { response?: { status?: number } }).response?.status === 409) continue; // another member was first: use theirs
						throw err;
					}
					continue; // fetch what the server now holds
				}

				for (const k of st.mine) {
					if (state.keys.has(k.epoch) || state.locked.has(k.epoch)) continue;
					try {
						state.keys.set(k.epoch, await unwrapChatKey(id, me, k.wrappedBy, k.wrapperKey, chatId, k.epoch, k));
					} catch {
						state.locked.add(k.epoch);
					}
				}

				// someone cannot open the current key (a new device without a backup, or reset keys): share it with them
				const current = state.keys.get(st.keyEpoch);
				const targets = st.missing.filter((u) => u !== me && publicOf[u] && !changed.includes(u));
				if (mutate && current && targets.length) {
					const keys = await Promise.all(targets.map(async (u) => ({ user: u, ...(await wrapChatKey(id, me, u, publicOf[u]!, chatId, st.keyEpoch, current)) })));
					await api.post(`/chats/${chatId}/keys`, { epoch: st.keyEpoch, keys }).catch(() => {});
				}
				break;
			}
			bump();
			return state;
		},
		[me]
	);

	// One at a time per chat: two syncs must not both make a key
	const syncChat = useCallback(
		(chatId: string, mutate = true) => {
			const next = (locks.current.get(chatId) ?? Promise.resolve()).catch(() => {}).then(() => doSync(chatId, mutate));
			locks.current.set(chatId, next);
			return next;
		},
		[doSync]
	);

	const encrypt = useCallback(
		async (chatId: string, messageId: string, text: string) => {
			let state = states.current.get(chatId);
			if (!isReady(state)) state = await syncChat(chatId, true);
			if (!isReady(state)) throw new Error('This chat is not ready for messages yet');
			return encryptText(state!.keys.get(state!.epoch)!, state!.epoch, chatId, messageId, me, text);
		},
		[me, syncChat]
	);

	const decrypt = useCallback(
		async (chatId: string, m: { id: string; sender: string; enc: Envelope }) => {
			const known = plain.get(m.id);
			if (known !== undefined) return known;
			let state = states.current.get(chatId);
			if (!state?.keys.has(m.enc.epoch) && !state?.locked.has(m.enc.epoch)) state = await syncChat(chatId, false);
			const key = state?.keys.get(m.enc.epoch);
			if (!key) throw new LockedError();
			const text = await decryptText(key, m.enc, chatId, m.id, m.sender);
			plain.set(m.id, text);
			return text;
		},
		[syncChat]
	);

	const acceptChange = useCallback(
		async (chatId: string, userId: string) => {
			const fp = states.current.get(chatId)?.fingerprints[userId];
			if (!fp) return;
			pins.current[userId] = fp;
			savePins(me, pins.current);
			await syncChat(chatId, true);
		},
		[me, syncChat]
	);

	// Somebody made, shared or lost a key, or people joined or left: look again at the chats this app has open or has read from
	useSocketEvent<{ chatId: string }>('chatKeysChanged', ({ chatId }) => {
		if (states.current.has(chatId) && identity.current) syncChat(chatId, true).catch(() => {});
	});
	useSocketEvent<ChatSummary>('chatUpdated', (chat) => {
		const s = states.current.get(chat._id);
		if (s && identity.current && (chat.needsRotation !== s.needsRotation || (chat.keyEpoch ?? 0) !== s.epoch)) syncChat(chat._id, true).catch(() => {});
	});

	const value = useMemo<E2EEValue>(
		() => ({ status, hasBackup, canRestore, error, version, setup, restore, reset, backUp, forgetKeys, myFingerprint, chatState: (id) => states.current.get(id), syncChat, encrypt, decrypt, acceptChange }),
		[status, hasBackup, canRestore, error, version, setup, restore, reset, backUp, forgetKeys, myFingerprint, syncChat, encrypt, decrypt, acceptChange]
	);
	return <E2EEContext.Provider value={value}>{children}</E2EEContext.Provider>;
};

export const useE2EE = () => {
	const ctx = useContext(E2EEContext);
	if (!ctx) throw new Error('useE2EE must be used inside <E2EEProvider>');
	return ctx;
};

/** The keys of one open chat: opens it (and makes or shares keys when needed), and says whether messages can be sent */
export const useChatKeys = (chatId: string) => {
	const { syncChat, chatState, acceptChange, version, status: identityStatus } = useE2EE();
	useEffect(() => {
		if (identityStatus === 'ready') syncChat(chatId, true).catch(() => {});
	}, [chatId, identityStatus, syncChat]);
	void version; // re-render when anything changed
	const state = chatState(chatId);
	const reason = blockedReason(state);
	const status: ChatKeysStatus = !state?.loaded ? 'loading' : reason ? 'blocked' : 'ready';
	return { status, reason, changed: state?.changed ?? [], fingerprints: state?.fingerprints ?? {}, accept: (userId: string) => acceptChange(chatId, userId) };
};

/** The text of a message: decrypted when encrypted (or what a system notice says). `locked` means it can't be opened on this device. */
export const useDecrypted = (chatId: string, m: { _id?: string; sender?: string; enc?: Envelope | null; content?: string }) => {
	const { decrypt, version } = useE2EE();
	const [result, setResult] = useState<{ text: string; locked: boolean } | null>(null);
	const id = m._id ?? '';
	const sender = m.sender ?? '';
	const enc = m.enc;
	useEffect(() => {
		if (!enc || !id) return;
		let off = false;
		decrypt(chatId, { id, sender, enc })
			.then((text) => !off && setResult({ text, locked: false }))
			.catch(() => !off && setResult({ text: '', locked: true }));
		return () => {
			off = true;
		};
	}, [chatId, id, sender, enc?.ct, enc?.epoch, decrypt, version]); // eslint-disable-line react-hooks/exhaustive-deps
	if (!enc) return { text: m.content ?? '', locked: false, pending: false };
	const known = plain.get(id);
	if (known !== undefined) return { text: known, locked: false, pending: false };
	return result ? { ...result, pending: false } : { text: '', locked: false, pending: true };
};
