const Chat = require('../models/chat.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const format = require('../utils/e2eeFormat');
const { isId, idOf } = require('../utils/chatAccess');
const { broadcastChat } = require('../services/groupService');
const { emitToUsers } = require('../socket/realtime');

/**
 * End-to-end encryption, server side. The server never sees a message text or a private key: it stores public keys, an
 * encrypted backup of a private key, keys wrapped for each member of a chat, and ciphertext. See docs/E2EE.md.
 */

// Tells everyone in these chats to fetch the chat keys again (someone made, shared or lost a key)
const keysChanged = async (userId, chats) => {
	for (const chat of chats) emitToUsers(chat.participants.map(idOf), 'chatKeysChanged', { chatId: String(chat._id) });
};

// GET /api/keys/me: my public key and my encrypted backup (to restore on a new device)
const getMyKeys = asyncHandler(async (req, res) => {
	const user = await User.findById(req.user._id).select('+keyBackup');
	res.json({ success: true, publicKey: user.publicKey, backup: user.keyBackup || null });
});

// PUT /api/keys/me { publicKey, backup?, reset? }: publish my public key.
// Only once: replacing an existing key needs `reset: true`, which means "I lost my private key". Everything wrapped for the
// old key is then useless, so it is dropped, and the other members of my chats are asked to share the chat keys again.
const putMyKeys = asyncHandler(async (req, res) => {
	const publicKey = format.publicKey(req.body.publicKey);
	const backup = req.body.backup ? format.backup(req.body.backup) : null;
	const me = req.user._id;
	if (req.user.publicKey && !req.body.reset) throw new HttpError(409, 'You already have encryption keys');

	await User.updateOne({ _id: me }, { $set: { publicKey, keyBackup: backup, keyUpdatedAt: new Date() } });
	if (req.user.publicKey) {
		await Chat.updateMany({ participants: me }, { $pull: { keys: { user: me } } });
		await keysChanged(me, await Chat.find({ participants: me }, { participants: 1 }).lean());
	}
	res.json({ success: true });
});

// PUT /api/keys/me/backup { backup }: set or replace the encrypted backup (for example a new recovery passphrase)
const putBackup = asyncHandler(async (req, res) => {
	if (!req.user.publicKey) throw new HttpError(409, 'Create your encryption keys first');
	await User.updateOne({ _id: req.user._id }, { $set: { keyBackup: format.backup(req.body.backup) } });
	res.json({ success: true });
});

// GET /api/keys?ids=a,b: public keys of people (public keys are not secret; people need them to share chat keys)
const getPublicKeys = asyncHandler(async (req, res) => {
	const ids = [...new Set(String(req.query.ids || '').split(',').filter(Boolean))].slice(0, 100);
	if (!ids.every(isId)) throw new HttpError(400, 'Invalid user id');
	const users = await User.find({ _id: { $in: ids }, publicKey: { $ne: null } }, { publicKey: 1 }).lean();
	res.json({ success: true, keys: users.map((u) => ({ userId: String(u._id), publicKey: u.publicKey })) });
});

const chatWithKeys = async (chatId, userId) => {
	if (!isId(chatId)) throw new HttpError(400, 'Invalid chat id');
	const chat = await Chat.findOne({ _id: chatId, participants: userId }).select('+keys');
	if (!chat) throw new HttpError(404, 'Chat not found');
	return chat;
};

// GET /api/chats/:chatId/keys: my wrapped keys for this chat (every epoch), the members' public keys, and who is missing a key
const getChatKeys = asyncHandler(async (req, res) => {
	const chat = await chatWithKeys(req.params.chatId, req.user._id);
	const members = chat.participants.map(idOf);
	const users = await User.find({ _id: { $in: members } }, { publicKey: 1 }).lean();
	const haveCurrent = new Set(chat.keys.filter((k) => k.epoch === chat.keyEpoch).map((k) => idOf(k.user)));
	res.json({
		success: true,
		keyEpoch: chat.keyEpoch,
		needsRotation: chat.needsRotation,
		mine: chat.keys.filter((k) => idOf(k.user) === String(req.user._id)).map((k) => ({ epoch: k.epoch, wrappedBy: idOf(k.wrappedBy), wrapperKey: k.wrapperKey, iv: k.iv, wrapped: k.wrapped })),
		members: users.map((u) => ({ userId: String(u._id), publicKey: u.publicKey })),
		// people who are in the chat but cannot read the current epoch (new device without a backup, or reset keys)
		missing: chat.keyEpoch > 0 && !chat.needsRotation ? members.filter((m) => !haveCurrent.has(m)) : [],
	});
});

// POST /api/chats/:chatId/keys { epoch, keys: [{ user, iv, wrapped }] }
//  - epoch = keyEpoch + 1: a new chat key. It must be wrapped for *every* current member (the server checks who, not what).
//  - epoch = keyEpoch: share the current key with members who lack it (never replaces an existing one).
const postChatKeys = asyncHandler(async (req, res) => {
	const me = req.user._id;
	if (!req.user.publicKey) throw new HttpError(409, 'Create your encryption keys first');
	const chat = await chatWithKeys(req.params.chatId, me);
	const { epoch } = req.body;
	if (!Number.isInteger(epoch)) throw new HttpError(400, 'Invalid key epoch');
	const list = Array.isArray(req.body.keys) ? req.body.keys : [];
	if (!list.length || list.length > Chat.MAX_GROUP_MEMBERS) throw new HttpError(400, 'Invalid list of keys');

	const members = chat.participants.map(idOf);
	const seen = new Set();
	const entries = list.map((item) => {
		const user = String(item?.user);
		if (!members.includes(user) || seen.has(user)) throw new HttpError(400, 'Keys must be for distinct members of the chat');
		seen.add(user);
		return { user, epoch, wrappedBy: me, wrapperKey: req.user.publicKey, ...format.wrappedKey(item) };
	});

	if (epoch === chat.keyEpoch + 1) {
		if (entries.length !== members.length) throw new HttpError(400, 'A new key must be shared with every member');
		// The filter repeats what was checked: if the epoch or the members changed meanwhile, nothing is written
		const { modifiedCount } = await Chat.updateOne({ _id: chat._id, keyEpoch: chat.keyEpoch, participants: chat.participants }, { $set: { keyEpoch: epoch, needsRotation: false }, $push: { keys: { $each: entries } } });
		if (!modifiedCount) throw new HttpError(409, 'The chat keys changed, please try again');
	} else if (epoch === chat.keyEpoch && epoch > 0 && !chat.needsRotation) {
		let added = 0;
		for (const entry of entries) {
			if (chat.keys.some((k) => k.epoch === epoch && idOf(k.user) === entry.user)) continue;
			const { modifiedCount } = await Chat.updateOne({ _id: chat._id, keyEpoch: epoch, keys: { $not: { $elemMatch: { user: entry.user, epoch } } } }, { $push: { keys: entry } });
			added += modifiedCount;
		}
		if (!added) {
			// Another member already created/shared these keys before this request read the chat: signal 409 so callers re-sync instead of thinking their upload won
			if (entries.every((e) => chat.keys.some((k) => k.epoch === epoch && idOf(k.user) === e.user && idOf(k.wrappedBy) !== String(me)))) {
				throw new HttpError(409, 'The chat keys changed, please try again');
			}
			return res.json({ success: true });
		}
	} else {
		throw new HttpError(409, 'The chat keys changed, please try again');
	}

	await keysChanged(me, [chat]);
	await broadcastChat(await Chat.findById(chat._id)); // the new epoch / "no rotation needed" reaches every member's chat list
	res.json({ success: true });
});

module.exports = { getMyKeys, putMyKeys, putBackup, getPublicKeys, getChatKeys, postChatKeys };
