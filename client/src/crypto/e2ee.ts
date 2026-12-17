/**
 * End-to-end encryption primitives (Web Crypto only, no libraries). The protocol is described in docs/E2EE.md; the server's
 * tests run the same steps (server/tests/e2ee-client.js), so keep the two in step.
 *
 *  - identity:   one ECDH P-256 key pair per person (the private key never leaves the browser, except as an encrypted backup)
 *  - chat key:   a random AES-256-GCM key per chat and epoch, wrapped for each member with ECDH(identity keys) + HKDF
 *  - messages:   AES-GCM under the chat key; chat, message id, sender and epoch are authenticated
 *  - backup:     the private key, AES-GCM-encrypted with a key from a recovery passphrase (PBKDF2-SHA256)
 */
const { subtle } = globalThis.crypto;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ECDH: EcKeyGenParams = { name: 'ECDH', namedCurve: 'P-256' };

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 10;

// ---- bytes <-> base64
export const toB64 = (buf: ArrayBuffer | Uint8Array): string => {
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s);
};
export const fromB64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const random = (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const bytes = (s: string) => encoder.encode(s);

export interface Identity {
	privateKey: CryptoKey;
	/** base64 SPKI */
	publicKey: string;
}

export interface KeyBackup {
	v: 1;
	salt: string;
	iterations: number;
	iv: string;
	ct: string;
}

export interface Envelope {
	epoch: number;
	iv: string;
	ct: string;
}

export interface WrappedKey {
	iv: string;
	wrapped: string;
}

// ---- identity
export const generateIdentity = async (): Promise<Identity> => {
	const pair = await subtle.generateKey(ECDH, true, ['deriveBits']);
	return { privateKey: pair.privateKey, publicKey: toB64(await subtle.exportKey('spki', pair.publicKey)) };
};

/** A short code to compare out loud or on paper: people check theirs match, to be sure nobody swapped a key in between */
export const fingerprint = async (publicKey: string): Promise<string> => {
	const hash = new Uint8Array(await subtle.digest('SHA-256', fromB64(publicKey) as BufferSource));
	const hex = [...hash.slice(0, 15)].map((b) => b.toString(16).padStart(2, '0')).join('');
	return hex.match(/.{1,5}/g)!.join(' ');
};

// ---- recovery backup
const passphraseKey = async (passphrase: string, salt: Uint8Array, iterations: number) =>
	subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, await subtle.importKey('raw', bytes(passphrase), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

const backupAad = (userId: string) => bytes(`vedaz-e2ee/backup/v1|${userId}`);

export const makeBackup = async (identity: Identity, userId: string, passphrase: string): Promise<KeyBackup> => {
	const salt = random(16);
	const iv = random(12);
	const pkcs8 = await subtle.exportKey('pkcs8', identity.privateKey);
	const ct = await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: backupAad(userId) as BufferSource }, await passphraseKey(passphrase, salt, PBKDF2_ITERATIONS), pkcs8);
	return { v: 1, salt: toB64(salt), iterations: PBKDF2_ITERATIONS, iv: toB64(iv), ct: toB64(ct) };
};

/** Throws when the passphrase is wrong (the AES-GCM tag does not match) */
export const restoreBackup = async (backup: KeyBackup, userId: string, passphrase: string, publicKey: string): Promise<Identity> => {
	const key = await passphraseKey(passphrase, fromB64(backup.salt), backup.iterations);
	const pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(backup.iv) as BufferSource, additionalData: backupAad(userId) as BufferSource }, key, fromB64(backup.ct) as BufferSource);
	return { privateKey: await subtle.importKey('pkcs8', pkcs8, ECDH, true, ['deriveBits']), publicKey };
};

// ---- chat keys
export const generateChatKey = () => subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

const wrapInfo = (chatId: string, epoch: number, wrapperId: string, recipientId: string) => bytes(`vedaz-e2ee/wrap/v1|${chatId}|${epoch}|${wrapperId}|${recipientId}`);

const wrappingKey = async (myPrivate: CryptoKey, theirPublic: string, info: Uint8Array) => {
	const theirs = await subtle.importKey('spki', fromB64(theirPublic) as BufferSource, ECDH, false, []);
	const secret = await subtle.deriveBits({ name: 'ECDH', public: theirs }, myPrivate, 256);
	return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: info as BufferSource }, await subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};

/** The chat key, encrypted so that only `recipient` (and `wrapper`) can open it */
export const wrapChatKey = async (me: Identity, myId: string, recipientId: string, recipientPublic: string, chatId: string, epoch: number, chatKey: CryptoKey): Promise<WrappedKey> => {
	const info = wrapInfo(chatId, epoch, myId, recipientId);
	const iv = random(12);
	const raw = await subtle.exportKey('raw', chatKey);
	return { iv: toB64(iv), wrapped: toB64(await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: info as BufferSource }, await wrappingKey(me.privateKey, recipientPublic, info), raw)) };
};

export const unwrapChatKey = async (me: Identity, myId: string, wrapperId: string, wrapperPublic: string, chatId: string, epoch: number, wrapped: WrappedKey): Promise<CryptoKey> => {
	const info = wrapInfo(chatId, epoch, wrapperId, myId);
	const raw = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(wrapped.iv) as BufferSource, additionalData: info as BufferSource }, await wrappingKey(me.privateKey, wrapperPublic, info), fromB64(wrapped.wrapped) as BufferSource);
	return subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
};

// ---- messages
const messageAad = (chatId: string, messageId: string, senderId: string, epoch: number) => bytes(`vedaz-e2ee/msg/v1|${chatId}|${messageId}|${senderId}|${epoch}`);

export const encryptText = async (chatKey: CryptoKey, epoch: number, chatId: string, messageId: string, senderId: string, text: string): Promise<Envelope> => {
	const iv = random(12);
	const ct = await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: messageAad(chatId, messageId, senderId, epoch) as BufferSource }, chatKey, bytes(text));
	return { epoch, iv: toB64(iv), ct: toB64(ct) };
};

export const decryptText = async (chatKey: CryptoKey, envelope: Envelope, chatId: string, messageId: string, senderId: string): Promise<string> =>
	decoder.decode(await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(envelope.iv) as BufferSource, additionalData: messageAad(chatId, messageId, senderId, envelope.epoch) as BufferSource }, chatKey, fromB64(envelope.ct) as BufferSource));
