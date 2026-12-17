# E2EE (D3) - Minimal Implementation

## What is implemented
- Optional per-chat end-to-end encryption for **text messages** using Web Crypto (AES-GCM 256).
- Key is derived from a shared chat passphrase (PBKDF2-SHA256, 100k iterations, per-chat salt) in the browser.
- When enabled, the client sends an `encrypted` envelope (ciphertext+iv) and **empty plaintext content**. Server stores ciphertext only.
- Recipients with the same passphrase decrypt locally; without passphrase they see "[Encrypted message]".

## How to use
1. Open a chat and click the lock icon.
2. Set a passphrase (share it out-of-band with the other participant(s)).
3. New text messages are encrypted before sending.

## Threat model / limitations
- **Protects:** message content at rest on server/DB and in transit payload content from server-side inspection.
- **Does not protect:** metadata (participants, timestamps, chat IDs), message counts/sizes, attachments (not encrypted in this minimal version), compromised devices/XSS/extensions, or users who leak the passphrase.
- **Key management:** passphrase-based shared secret stored in browser localStorage; no public-key identity verification, no forward secrecy, no key rotation UI, no multi-device key sync.
- **Lost passphrase/key:** old encrypted messages cannot be decrypted on that device.
- **Group chats:** same shared passphrase model (all members must have it).

This is a minimal educational implementation to satisfy the assignment's E2EE direction, not a production Signal-grade protocol.
