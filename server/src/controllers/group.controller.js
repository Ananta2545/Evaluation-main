const Chat = require('../models/chat.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireGroupFor, isAdmin } = require('../utils/chatAccess');
const { MEMBER_FIELDS, toChatDto } = require('../utils/chatDto');
const { refreshStatuses } = require('../services/messageService');
const { requireKeys } = require('../utils/keyAccess');
const { namesOf, broadcastChat, announce, notifyRemoved, deleteGroup } = require('../services/groupService');

const same = (a, b) => String(a) === String(b);

const groupName = (value) => {
	const name = String(value ?? '').trim();
	if (!name || name.length > 60) throw new HttpError(400, 'Please enter a group name (up to 60 characters)');
	return name;
};

// A list of distinct, valid ids of people that exist (never the caller: they are in the group already)
const peopleIds = async (value, callerId) => {
	const ids = [...new Set((Array.isArray(value) ? value : []).map(String))].filter((id) => !same(id, callerId));
	if (!ids.every(isId)) throw new HttpError(400, 'Invalid user id');
	if (ids.length >= Chat.MAX_GROUP_MEMBERS) throw new HttpError(400, `A group has up to ${Chat.MAX_GROUP_MEMBERS} members`); // before any database work
	if ((await User.countDocuments({ _id: { $in: ids } })) !== ids.length) throw new HttpError(404, 'User not found');
	return ids;
};

const respond = async (res, chat, viewerId, status = 200) => {
	await chat.populate('participants', MEMBER_FIELDS);
	res.status(status).json({ success: true, chat: toChatDto(chat, viewerId) });
};

// POST /api/chats/groups { name, userIds[] }: the caller creates a group and is its first admin
const createGroup = asyncHandler(async (req, res) => {
	const me = req.user._id;
	const name = groupName(req.body.name);
	const ids = await peopleIds(req.body.userIds, me);
	if (!ids.length) throw new HttpError(400, 'Add at least one other person');
	await requireKeys([me, ...ids]);

	const chat = await Chat.create({ isGroup: true, name, participants: [me, ...ids], admins: [me], createdBy: me });
	await broadcastChat(chat);
	await announce(chat, me, `${req.user.name} created the group "${name}"`);
	await respond(res, chat, me, 201);
});

// PATCH /api/chats/:chatId { name }: admins rename the group
const renameGroup = asyncHandler(async (req, res) => {
	const chat = await requireGroupFor(req.params.chatId, req.user._id, { admin: true });
	const name = groupName(req.body.name);
	if (name !== chat.name) {
		chat.name = name;
		await chat.save();
		await broadcastChat(chat);
		await announce(chat, req.user._id, `${req.user.name} changed the group name to "${name}"`);
	}
	await respond(res, chat, req.user._id);
});

// POST /api/chats/:chatId/members { userIds[] }: admins add people (people already in the group are skipped)
const addMembers = asyncHandler(async (req, res) => {
	const chat = await requireGroupFor(req.params.chatId, req.user._id, { admin: true });
	const ids = (await peopleIds(req.body.userIds, req.user._id)).filter((id) => !chat.participants.some((p) => same(p, id)));
	if (!ids.length) throw new HttpError(400, 'Choose people who are not in the group yet');
	if (chat.participants.length + ids.length > Chat.MAX_GROUP_MEMBERS) throw new HttpError(400, `A group has up to ${Chat.MAX_GROUP_MEMBERS} members`);

	await requireKeys(ids);
	chat.participants.push(...ids);
	if (chat.keyEpoch > 0) chat.needsRotation = true; // the new people must not read what came before: a new key is made first
	await chat.save();
	const names = await namesOf(ids);
	await broadcastChat(chat);
	await announce(chat, req.user._id, `${req.user.name} added ${ids.map((id) => names[id]).join(', ')}`);
	await respond(res, chat, req.user._id);
});

// DELETE /api/chats/:chatId/members/:userId: an admin removes someone, or anyone leaves (userId is their own)
const removeMember = asyncHandler(async (req, res) => {
	const me = req.user._id;
	const { userId } = req.params;
	const leaving = same(userId, me);
	const chat = await requireGroupFor(req.params.chatId, me, { admin: !leaving });
	if (!isId(userId) || !chat.participants.some((p) => same(p, userId))) throw new HttpError(404, 'That person is not in the group');

	const targetName = (await namesOf([userId]))[userId];
	chat.participants = chat.participants.filter((p) => !same(p, userId));
	chat.admins = chat.admins.filter((a) => !same(a, userId));
	if (chat.keyEpoch > 0) chat.needsRotation = true; // the person who left must not read what comes next
	if (!chat.participants.length) {
		notifyRemoved(userId, chat);
		await deleteGroup(chat); // the last person left: nobody can read it any more
		return res.json({ success: true, chat: null });
	}
	// A group always keeps an admin: when the last one goes, the member who has been in the group longest takes over
	const newAdmin = chat.admins.length ? null : chat.participants[0];
	if (newAdmin) chat.admins = [newAdmin];
	await chat.save();
	await Chat.updateOne({ _id: chat._id }, { $pull: { keys: { user: userId } } }); // their wrapped keys are of no use to anyone now

	notifyRemoved(userId, chat);
	await broadcastChat(chat);
	await announce(chat, leaving ? userId : me, leaving ? `${targetName} left` : `${req.user.name} removed ${targetName}`);
	if (newAdmin) await announce(chat, newAdmin, `${(await namesOf([newAdmin]))[String(newAdmin)]} is now an admin`);
	await refreshStatuses(chat);
	await respond(res, chat, me);
});

// PATCH /api/chats/:chatId/members/:userId { admin: boolean }: admins make someone an admin, or take it away
const setAdmin = asyncHandler(async (req, res) => {
	const chat = await requireGroupFor(req.params.chatId, req.user._id, { admin: true });
	const { userId } = req.params;
	if (typeof req.body.admin !== 'boolean') throw new HttpError(400, '"admin" must be true or false');
	if (!isId(userId) || !chat.participants.some((p) => same(p, userId))) throw new HttpError(404, 'That person is not in the group');
	if (isAdmin(chat, userId) !== req.body.admin) {
		if (!req.body.admin && chat.admins.length === 1) throw new HttpError(400, 'A group needs at least one admin');
		chat.admins = req.body.admin ? [...chat.admins, userId] : chat.admins.filter((a) => !same(a, userId));
		await chat.save();
		const targetName = (await namesOf([userId]))[userId];
		await broadcastChat(chat);
		await announce(chat, req.user._id, req.body.admin ? `${req.user.name} made ${targetName} an admin` : `${req.user.name} removed ${targetName} as an admin`);
	}
	await respond(res, chat, req.user._id);
});

module.exports = { createGroup, renameGroup, addMembers, removeMember, setAdmin };
