// Minimal E2EE helper (D3).
// Threat model (summary): server stores ciphertext only for encrypted messages.
// Keys are derived from a shared passphrase per chat and stored locally in browser storage.
// This protects message content from DB/server reads, but NOT from a compromised client/device,
// XSS, malicious browser extensions, or someone who obtains the passphrase.
// Metadata (who/when/which chat) is still visible. Attachments are not encrypted in this minimal version.

const enc = new TextEncoder();
const dec = new TextDecoder();

const keyName = (chatId: string) => `vedaz-e2ee:${chatId}`;

export const getChatPassphrase = (chatId: string) => localStorage.getItem(keyName(chatId)) || '';
export const setChatPassphrase = (chatId: string, passphrase: string) => {
	if (passphrase) localStorage.setItem(keyName(chatId), passphrase);
	else localStorage.removeItem(keyName(chatId));
};

async function deriveKey(passphrase: string, chatId: string) {
	const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
	return crypto.subtle.deriveKey(
		{ name: 'PBKDF2', salt: enc.encode('vedaz-chat:' + chatId), iterations: 100000, hash: 'SHA-256' },
		base,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt', 'decrypt'],
	);
}

const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encryptText(chatId: string, plain: string) {
	const passphrase = getChatPassphrase(chatId);
	if (!passphrase) return null;
	const key = await deriveKey(passphrase, chatId);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain));
	return { v: 1, alg: 'AES-GCM', iv: b64(iv), ciphertext: b64(ciphertext), keyId: 'passphrase-v1' };
}

export async function decryptText(chatId: string, envelope: { iv: string; ciphertext: string } | null | undefined) {
	if (!envelope?.ciphertext) return null;
	const passphrase = getChatPassphrase(chatId);
	if (!passphrase) return null;
	try {
		const key = await deriveKey(passphrase, chatId);
		const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(envelope.iv) }, key, unb64(envelope.ciphertext));
		return dec.decode(plain);
	} catch {
		return null;
	}
}
