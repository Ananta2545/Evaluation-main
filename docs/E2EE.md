# End-to-end encryption (D3)

The text of every message is encrypted in the sender's browser and opened in the receivers' browsers. The server stores and
passes on ciphertext; it never holds a message text or a private key.

## What it protects, and what it does not

**Protected, against anyone who can read the database, the server's memory or the network (or a server operator who only watches):**
the text of messages, in one-to-one chats and groups, including the preview in the chat list.

**Not protected:**

- **Metadata.** The server knows who talks to whom, when, how often, the size of each message, who is in each group, and when people
  are online.
- **Files and voice notes.** Attachments are uploaded as they are and are still readable by the server. (Encrypting them is the next
  step; it needs the file to be encrypted before upload and opened after download.) The security-code dialog says so.
- **System notices** ("Ann added Bob") are written by the server, so they are plain text.
- **A malicious server that changes what the app does** (it serves the JavaScript). A server could serve a modified app that leaks
  keys. This is the limit of every browser-based E2EE app; it needs signed native apps to fix.
- **Someone who swaps a public key** while a chat is being set up (a "man in the middle" at the server). The first key the app sees
  for each person is remembered, and a different one later raises a warning that stops anything new from being shared with that
  person until it is accepted. A key seen for the very first time can't be checked, so people can compare **security codes** (chat
  header, "Messages are end-to-end encrypted") in person or by phone.
- **A script running in the page** (cross-site scripting) can use the keys the page can use. The private key is stored in IndexedDB
  and is deliberately extractable so a backup can be made later; making it non-extractable would not stop a script from decrypting.
- **Forward secrecy per message.** There is a new chat key when people join or leave, not for every message. Someone who steals a
  chat key can read the messages of that epoch.
- **Weak recovery passphrases.** The key backup on the server can be attacked offline; PBKDF2 with 600,000 rounds slows that down but
  a short passphrase can still be guessed. The app asks for at least 10 characters.

## The protocol

All of it uses the browser's Web Crypto API; there are no crypto libraries. `client/src/crypto/e2ee.ts` is the app's code and
`server/tests/e2ee-client.js` is a second implementation used by the tests; `server/tests/e2ee-interop.test.js` compiles the first
and checks that the two open each other's output.

| Thing | How |
| --- | --- |
| Identity | One ECDH P-256 key pair per person, made in the browser. The public key (SPKI, base64) is published to the server. The private key stays in IndexedDB. |
| Chat key | A random AES-256-GCM key for each chat and **epoch**, made by whichever member's app needs one first. |
| Sharing a chat key | Wrapped for **each member**: ECDH(my private, their public) -> HKDF-SHA256 (info binds chat, epoch, wrapper and recipient) -> AES-GCM of the 32-byte key. The server stores the wrapped copies, and the wrapper's public key at that moment. |
| Message | AES-GCM under the chat key with a random 12-byte iv. The authenticated data is `chat id, message id, sender id, epoch`, so the server cannot move a ciphertext to another message, chat or sender. The message id is made by the sender's app before sending. |
| Backup | The private key (PKCS#8) encrypted with AES-GCM under a key from the **recovery passphrase** (PBKDF2-SHA256, 600,000 rounds, 16-byte salt), bound to the account id. The login password is not used: the server sees it. |
| Security code | The first 15 bytes of SHA-256 of the public key, in hex groups. |

### When there is a new chat key

A chat starts with epoch 0 (no key). The first app to open it makes epoch 1 and wraps it for every member. A **new epoch** is made when

- **someone is added**: so the newcomer can't read what came before (the server doesn't show them older messages either);
- **someone is removed or leaves**: so they can't read what comes next. Their stored wrapped keys are deleted.

Until a member's app has made the new key, the chat is marked `needsRotation` and the server refuses messages for it
(`KEY_ROTATION_REQUIRED`). The sender's app notices, makes the key and sends; this is normally invisible. Two apps making a key at the
same moment is safe: the server accepts one (`epoch = keyEpoch + 1`, checked together with the member list in one atomic update) and
the other app uses it.

The server can verify **who** a key is wrapped for and that it has the right size; it can't verify that the wrapped key is correct
(it can't open it). A member who uploads garbage can only break the chat for themselves and the others, as they could by spamming it.

## Losing a key

Three situations, all handled in the app (`EncryptionGate`):

1. **New device, passphrase known.** Log in, type the recovery passphrase, the backup is decrypted in the browser and every old
   message opens: nothing else has to happen.
2. **New device, passphrase forgotten (or no backup was made).** *Make new keys.* The old private key is gone for good, so messages
   sent under chat keys that were only wrapped for it stay locked ("This message can't be opened on this device"). The server drops
   the wrapped keys for the old key and tells the other members; the next member to open the chat **wraps the current chat key for
   the new key** (the server lists who lacks it as `missing`), so the person reads new messages and the ones of the current epoch.
   Earlier epochs stay closed, by design: they are not re-shared.
3. **The server forgot** (an empty database): the app publishes the key it still has.

Other members see a *security code changed* banner when somebody makes new keys; nothing new is shared with that person until they
choose **Accept**.

Logging out keeps the key on the device (so logging back in doesn't need the passphrase). The logout dialog has a second option that
also removes it, for shared computers.

## Upgrading

- Every person must open the app once to make keys (it asks for a recovery passphrase, or lets them skip the backup). Nobody can start
  a chat with, or add to a group, someone who hasn't (HTTP 409 with their name), because the chat couldn't be encrypted.
- Messages that already exist in the database are **plaintext** and can't be converted by the server (it has no keys). Clients show
  them as they are; they stay readable by the server. Remove them if that matters: `db.messages.deleteMany({ enc: { $exists: false }, type: 'text', content: { $ne: '' } })`.
- Plaintext is refused for all new messages (`PLAINTEXT`).

## Where things are

| | |
| --- | --- |
| Primitives | `client/src/crypto/e2ee.ts`, key storage `client/src/crypto/keystore.ts` |
| Identity and chat keys in the app | `client/src/context/E2EEContext.tsx` (`E2EEProvider`, `useChatKeys`, `useDecrypted`) |
| Screens | `EncryptionGate.tsx` (set up / restore / new keys), `KeyBackupBanner.tsx`, `LogoutDialog.tsx`, `ChatKeyBanner.tsx` |
| Server | `key.controller.js` (keys), `utils/e2eeFormat.js` (what is accepted), `socket/index.js` (ciphertext only), `group.controller.js` (new key on join/leave) |
| Tests | `server/tests/e2ee.test.js`, `e2ee-interop.test.js`, helper `e2ee-client.js` |
