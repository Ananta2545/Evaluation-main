const HttpError = require('./httpError');

// The server never decrypts anything, but it checks that what it stores has the right *shape* and size, so it cannot be
// filled with junk or huge blobs. Sizes are for: P-256 public key (SPKI, 91 bytes), AES-GCM (12-byte iv, 16-byte tag).
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const bytes = (s) => (typeof s === 'string' && s.length <= 40000 && s.length % 4 === 0 && B64.test(s) ? Buffer.from(s, 'base64').length : -1);

const PUBLIC_KEY_BYTES = 91;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const WRAPPED_KEY_BYTES = 32 + TAG_BYTES; // a 256-bit chat key plus the tag
const MAX_TEXT_BYTES = 4000 * 4; // 4000 characters, up to 4 bytes each in UTF-8
const MIN_PBKDF2_ITERATIONS = 100_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;

const bad = (message) => new HttpError(400, message);

const publicKey = (value) => {
	if (bytes(value) !== PUBLIC_KEY_BYTES) throw bad('Invalid public key');
	return value;
};

// A message envelope: { epoch, iv, ct }
const envelope = (value) => {
	if (!value || typeof value !== 'object') throw bad('Message is not encrypted');
	const { epoch, iv, ct } = value;
	if (!Number.isInteger(epoch) || epoch < 1) throw bad('Invalid key epoch');
	if (bytes(iv) !== IV_BYTES) throw bad('Invalid iv');
	const n = bytes(ct);
	if (n <= TAG_BYTES) throw bad('Message is empty');
	if (n > MAX_TEXT_BYTES + TAG_BYTES) throw bad('Message is too long');
	return { epoch, iv, ct };
};

// The private key, encrypted in the browser with a key made from the recovery passphrase
const backup = (value) => {
	if (!value || typeof value !== 'object') throw bad('Invalid key backup');
	const { v, salt, iterations, iv, ct } = value;
	if (v !== 1 || bytes(salt) !== 16 || bytes(iv) !== IV_BYTES) throw bad('Invalid key backup');
	if (!Number.isInteger(iterations) || iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) throw bad('Invalid key backup');
	if (bytes(ct) < TAG_BYTES || bytes(ct) > 512) throw bad('Invalid key backup'); // PKCS#8 P-256 is ~138 bytes
	return { v, salt, iterations, iv, ct };
};

// A chat key wrapped for one member
const wrappedKey = (value) => {
	if (!value || typeof value !== 'object') throw bad('Invalid wrapped key');
	if (bytes(value.iv) !== IV_BYTES || bytes(value.wrapped) !== WRAPPED_KEY_BYTES) throw bad('Invalid wrapped key');
	return { iv: value.iv, wrapped: value.wrapped };
};

module.exports = { publicKey, envelope, backup, wrappedKey };
