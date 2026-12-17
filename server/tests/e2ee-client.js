const { webcrypto } = require('node:crypto');
const { subtle } = webcrypto;

// A test double of the browser app's encryption (client/src/crypto/e2ee.ts): the same protocol, written with Node's Web Crypto,
// so the tests play real clients against the real server. If you change one, change the other (docs/E2EE.md has the protocol).
const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const rand = (n) => webcrypto.getRandomValues(new Uint8Array(n));
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

const generateIdentity = async () => {
	const pair = await subtle.generateKey(ECDH, true, ['deriveBits']);
	return { privateKey: pair.privateKey, publicKey: b64(await subtle.exportKey('spki', pair.publicKey)) };
};

// ---- recovery backup: the private key, encrypted with a key from a passphrase
const passphraseKey = async (passphrase, salt, iterations) =>
	subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

const makeBackup = async (identity, userId, passphrase, iterations = 100_000) => {
	const salt = rand(16);
	const iv = rand(12);
	const pkcs8 = await subtle.exportKey('pkcs8', identity.privateKey);
	const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`vedaz-e2ee/backup/v1|${userId}`) }, await passphraseKey(passphrase, salt, iterations), pkcs8);
	return { v: 1, salt: b64(salt), iterations, iv: b64(iv), ct: b64(ct) };
};

const restoreBackup = async (backup, userId, passphrase, publicKey) => {
	const key = await passphraseKey(passphrase, unb64(backup.salt), backup.iterations);
	const pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(backup.iv), additionalData: enc.encode(`vedaz-e2ee/backup/v1|${userId}`) }, key, unb64(backup.ct)); // throws on a wrong passphrase
	return { privateKey: await subtle.importKey('pkcs8', pkcs8, ECDH, true, ['deriveBits']), publicKey };
};

// ---- wrapping a chat key for a member: ECDH between the two identities, then HKDF, then AES-GCM
const wrapInfo = (chatId, epoch, wrapperId, recipientId) => enc.encode(`vedaz-e2ee/wrap/v1|${chatId}|${epoch}|${wrapperId}|${recipientId}`);
const wrapKey = async (myPrivate, theirPublicB64, info) => {
	const theirs = await subtle.importKey('spki', unb64(theirPublicB64), ECDH, false, []);
	const bits = await subtle.deriveBits({ name: 'ECDH', public: theirs }, myPrivate, 256);
	return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info }, await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
};
const wrap = async (myPrivate, theirPublic, info, chatKey) => {
	const iv = rand(12);
	const raw = await subtle.exportKey('raw', chatKey);
	return { iv: b64(iv), wrapped: b64(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, await wrapKey(myPrivate, theirPublic, info), raw)) };
};
const unwrap = async (myPrivate, wrapperPublic, info, { iv, wrapped }) =>
	subtle.importKey('raw', await subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: info }, await wrapKey(myPrivate, wrapperPublic, info), unb64(wrapped)), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);

// ---- messages: AES-GCM under the chat key; the chat, message id, sender and epoch are authenticated, so the server cannot
// move a ciphertext to another message, chat or sender
const msgAad = (chatId, messageId, senderId, epoch) => enc.encode(`vedaz-e2ee/msg/v1|${chatId}|${messageId}|${senderId}|${epoch}`);
const encryptText = async (chatKey, epoch, chatId, messageId, senderId, text) => {
	const iv = rand(12);
	return { epoch, iv: b64(iv), ct: b64(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: msgAad(chatId, messageId, senderId, epoch) }, chatKey, enc.encode(text))) };
};
const decryptText = async (chatKey, envelope, chatId, messageId, senderId) =>
	dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(envelope.iv), additionalData: msgAad(chatId, messageId, senderId, envelope.epoch) }, chatKey, unb64(envelope.ct)));

const makeId = () => Math.floor(Date.now() / 1000).toString(16).padStart(8, '0') + Buffer.from(rand(8)).toString('hex');

/** One person's app: their identity, the chat keys they hold, and the logic that keeps a chat's key usable. */
class TestClient {
	constructor({ api, user, token, identity }) {
		Object.assign(this, { api, user, token, identity });
		this.keys = new Map(); // `${chatId}:${epoch}` -> chat key
	}

	get id() {
		return this.user._id;
	}

	async publish(passphrase) {
		const backup = passphrase ? await makeBackup(this.identity, this.id, passphrase) : undefined;
		return this.api('PUT', '/keys/me', { token: this.token, body: { publicKey: this.identity.publicKey, backup } });
	}

	// Gets the chat's keys, makes a new one when the chat has none or needs a new one, shares the current key with members who
	// lack it, and opens the keys wrapped for me. Returns the server's view.
	async sync(chatId) {
		for (let attempt = 0; attempt < 3; attempt++) {
			let { body: st } = await this.api('GET', `/chats/${chatId}/keys`, { token: this.token });
			if (!st.success) throw new Error(`cannot get keys: ${JSON.stringify(st)}`);
			const publicOf = Object.fromEntries(st.members.map((m) => [m.userId, m.publicKey]));
			if (st.keyEpoch === 0 || st.needsRotation) {
				const epoch = st.keyEpoch + 1;
				if (st.members.some((m) => !m.publicKey)) throw new Error('a member has no encryption key');
				const chatKey = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
				const keys = await Promise.all(st.members.map(async (m) => ({ user: m.userId, ...(await wrap(this.identity.privateKey, m.publicKey, wrapInfo(chatId, epoch, this.id, m.userId), chatKey)) })));
				const res = await this.api('POST', `/chats/${chatId}/keys`, { token: this.token, body: { epoch, keys } });
				if (res.status === 409) continue; // somebody else made it first: use theirs
				if (!res.body.success) throw new Error(`cannot share keys: ${JSON.stringify(res.body)}`);
				continue;
			}
			for (const k of st.mine) {
				if (this.keys.has(`${chatId}:${k.epoch}`)) continue;
				this.keys.set(`${chatId}:${k.epoch}`, await unwrap(this.identity.privateKey, publicOf[k.wrappedBy], wrapInfo(chatId, k.epoch, k.wrappedBy, this.id), k));
			}
			const current = this.keys.get(`${chatId}:${st.keyEpoch}`);
			if (st.missing.length && current) {
				const keys = await Promise.all(st.missing.map(async (u) => ({ user: u, ...(await wrap(this.identity.privateKey, publicOf[u], wrapInfo(chatId, st.keyEpoch, this.id, u), current)) })));
				await this.api('POST', `/chats/${chatId}/keys`, { token: this.token, body: { epoch: st.keyEpoch, keys } });
			}
			return st;
		}
		throw new Error('could not settle the chat keys');
	}

	async keyFor(chatId, epoch) {
		if (!this.keys.has(`${chatId}:${epoch}`)) await this.sync(chatId);
		const key = this.keys.get(`${chatId}:${epoch}`);
		if (!key) throw new Error(`no key for epoch ${epoch}`);
		return key;
	}

	// Encrypts and sends a text like the app does; resolves with the server's ack
	async send(socket, chatId, text, id = makeId()) {
		const st = await this.sync(chatId);
		const envelope = await encryptText(this.keys.get(`${chatId}:${st.keyEpoch}`), st.keyEpoch, chatId, id, this.id, text.trim());
		return new Promise((resolve) => socket.emit('newMessage', { chatId, enc: envelope, _id: id }, resolve));
	}

	/** The text of a message (a message DTO, or the chat list's lastMessage); system notices are plain */
	async read(chatId, message) {
		if (!message.enc) return message.content;
		return decryptText(await this.keyFor(chatId, message.enc.epoch), message.enc, chatId, message._id, message.sender ?? message.senderId);
	}
}

module.exports = { TestClient, generateIdentity, makeBackup, restoreBackup, wrap, unwrap, wrapInfo, encryptText, decryptText, makeId, b64, unb64 };
