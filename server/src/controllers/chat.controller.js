const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, isGroupAdmin, requireGroupAdmin } = require('../utils/chatAccess');
const { emitToUser, isOnline } = require('../socket/realtime');
const { sendSystemMessage, emitMessageToChat, refreshGroupReadStatus } = require('../services/messageService');

const partnerFields = 'name avatarUrl about lastSeenAt';
const MAX_GROUP_NAME = 80;
const MAX_GROUP_MEMBERS = 50;

const toUserDto = (u) => ({ ...u.toJSON(), online: isOnline(u._id) });

const formatChat = (chat, viewerId, extra = {}) => {
	if (chat.isGroup) {
		return {
			_id: String(chat._id),
			isGroup: true,
			name: chat.name,
			participants: chat.participants.map(toUserDto),
			admins: (chat.admins || []).map((a) => String(a._id || a)),
			createdBy: chat.createdBy ? String(chat.createdBy._id || chat.createdBy) : null,
			partner: null,
			lastActivityAt: chat.lastActivityAt,
			createdAt: chat.createdAt,
			...extra,
		};
	}
	const partner = chat.participants.find((p) => String(p._id) !== String(viewerId));
	return {
		_id: String(chat._id),
		isGroup: false,
		partner: partner ? toUserDto(partner) : null,
		lastActivityAt: chat.lastActivityAt,
		createdAt: chat.createdAt,
		...extra,
	};
};

const lastMessageSummary = (msg) => ({
	_id: String(msg._id),
	content: msg.content,
	type: msg.type || 'text',
	hasAttachments: Boolean(msg.attachments?.length),
	senderId: String(msg.sender),
	status: msg.status,
	createdAt: msg.createdAt,
});

const validateGroupName = (raw) => {
	const name = String(raw || '').trim();
	if (!name) throw new HttpError(400, 'Group name is required');
	if (name.length > MAX_GROUP_NAME) throw new HttpError(400, `Group name is too long (max ${MAX_GROUP_NAME} characters)`);
	return name;
};

const emitGroupUpdate = async (chat, lastMsg) => {
	await chat.populate('participants', partnerFields);
	const dto = formatChat(chat, null, lastMsg ? { lastMessage: lastMessageSummary(lastMsg) } : {});
	for (const p of chat.participants) emitToUser(String(p._id), 'chatUpdated', dto);
	return dto;
};

// POST /api/chats { userId }: opens the chat with that person, creating it the first time
const accessChat = asyncHandler(async (req, res) => {
	const { userId } = req.body;
	if (!isId(userId)) throw new HttpError(400, 'A valid user id is required');
	if (String(userId) === String(req.user._id)) throw new HttpError(400, "You can't chat with yourself");
	if (!(await User.exists({ _id: userId }))) throw new HttpError(404, 'User not found');

	const pairKey = Chat.makePairKey(req.user._id, userId);
	let created = false;
	let chat = await Chat.findOne({ pairKey });
	if (!chat) {
		try {
			chat = await Chat.create({ participants: [req.user._id, userId], pairKey });
			created = true;
		} catch (err) {
			if (err.code !== 11000) throw err; // both people pressed "new chat" at once: use the one that won
			chat = await Chat.findOne({ pairKey });
		}
	}
	await chat.populate('participants', partnerFields);
	res.status(created ? 201 : 200).json({ success: true, chat: formatChat(chat, req.user._id) });
});

// POST /api/chats/group { name, participantIds }
const createGroup = asyncHandler(async (req, res) => {
	const name = validateGroupName(req.body.name);
	const rawIds = Array.isArray(req.body.participantIds) ? req.body.participantIds : [];
	if (rawIds.some((id) => !isId(id))) throw new HttpError(400, 'Invalid participant id');

	const memberIds = [...new Set(rawIds.map(String))].filter((id) => id !== String(req.user._id));
	if (!memberIds.length) throw new HttpError(400, 'Select at least one other member');
	if (memberIds.length >= MAX_GROUP_MEMBERS) throw new HttpError(400, `Group cannot exceed ${MAX_GROUP_MEMBERS} members`);

	const found = await User.countDocuments({ _id: { $in: memberIds } });
	if (found !== memberIds.length) throw new HttpError(404, 'One or more users not found');

	const chat = await Chat.create({ isGroup: true, name, participants: [req.user._id, ...memberIds], admins: [req.user._id], createdBy: req.user._id });
	const { message } = await sendSystemMessage({
		chat,
		senderId: req.user._id,
		content: `${req.user.name} created group "${name}"`,
		broadcast: false,
	});
	const dto = await emitGroupUpdate(chat, message);
	res.status(201).json({ success: true, chat: dto });
});

// PATCH /api/chats/:chatId { name }
const renameGroup = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const name = validateGroupName(req.body.name);
	if (name === chat.name) {
		await chat.populate('participants', partnerFields);
		return res.json({ success: true, chat: formatChat(chat, req.user._id) });
	}
	chat.name = name;
	await chat.save();

	const { message, dto: msgDto } = await sendSystemMessage({
		chat,
		senderId: req.user._id,
		content: `${req.user.name} renamed the group to "${name}"`,
		broadcast: false,
	});
	const dto = await emitGroupUpdate(chat, message);
	emitMessageToChat(chat, req.user._id, msgDto);
	res.json({ success: true, chat: dto });
});

// POST /api/chats/:chatId/members { userIds }
const addMembers = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const rawIds = Array.isArray(req.body.userIds) ? req.body.userIds : req.body.userId ? [req.body.userId] : [];
	if (rawIds.some((id) => !isId(id))) throw new HttpError(400, 'Invalid user id');

	const existing = new Set(chat.participants.map(String));
	const toAdd = [...new Set(rawIds.map(String))].filter((id) => !existing.has(id));
	if (!toAdd.length) throw new HttpError(400, 'No new members to add');
	if (chat.participants.length + toAdd.length > MAX_GROUP_MEMBERS) {
		throw new HttpError(400, `Group cannot exceed ${MAX_GROUP_MEMBERS} members`);
	}

	const users = await User.find({ _id: { $in: toAdd } }, 'name').lean();
	if (users.length !== toAdd.length) throw new HttpError(404, 'One or more users not found');

	chat.participants.push(...toAdd);
	await chat.save();

	const { message, dto: msgDto } = await sendSystemMessage({
		chat,
		senderId: req.user._id,
		content: `${req.user.name} added ${users.map((u) => u.name).join(', ')}`,
		broadcast: false,
	});
	const dto = await emitGroupUpdate(chat, message);
	emitMessageToChat(chat, req.user._id, msgDto);
	res.json({ success: true, chat: dto });
});

// DELETE /api/chats/:chatId/members/:userId
const removeMember = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	if (!chat.isGroup) throw new HttpError(400, 'Not a group chat');
	const targetId = String(req.params.userId);
	if (!isId(targetId)) throw new HttpError(400, 'Invalid user id');

	const isSelf = targetId === String(req.user._id);
	if (!isSelf && !isGroupAdmin(chat, req.user._id)) throw new HttpError(403, 'Only group admins can remove members');
	if (!chat.participants.some((p) => String(p) === targetId)) throw new HttpError(404, 'Member not found in group');
	if (!isSelf && chat.createdBy && String(chat.createdBy) === targetId) {
		throw new HttpError(403, 'Group creator cannot be removed');
	}

	const target = await User.findById(targetId, 'name').lean();
	chat.participants = chat.participants.filter((p) => String(p) !== targetId);
	chat.admins = chat.admins.filter((a) => String(a) !== targetId);
	if (isSelf && chat.createdBy && String(chat.createdBy) === targetId) chat.createdBy = undefined;

	if (!chat.participants.length) {
		await Message.deleteMany({ chat: chat._id });
		await chat.deleteOne();
		emitToUser(targetId, 'chatRemoved', { chatId: String(chat._id) });
		return res.json({ success: true, removed: true, chat: null });
	}

	if (!chat.admins.length) chat.admins = [chat.participants[0]];
	await chat.save();
	await refreshGroupReadStatus(chat._id);

	const content = isSelf ? `${req.user.name} left the group` : `${req.user.name} removed ${target?.name || 'a member'}`;
	const { message, dto: msgDto } = await sendSystemMessage({ chat, senderId: req.user._id, content, broadcast: false });
	const dto = await emitGroupUpdate(chat, message);
	emitToUser(targetId, 'chatRemoved', { chatId: String(chat._id) });
	emitMessageToChat(chat, req.user._id, msgDto);
	res.json({ success: true, chat: isSelf ? null : dto });
});

// PATCH /api/chats/:chatId/admins/:userId { admin: boolean }
const setMemberAdmin = asyncHandler(async (req, res) => {
	const chat = await requireGroupAdmin(req.params.chatId, req.user._id);
	const targetId = String(req.params.userId);
	if (!isId(targetId)) throw new HttpError(400, 'Invalid user id');
	if (typeof req.body.admin !== 'boolean') throw new HttpError(400, 'admin must be a boolean');
	if (!chat.participants.some((p) => String(p) === targetId)) throw new HttpError(404, 'Member not found in group');

	const makeAdmin = req.body.admin;
	const isSelf = targetId === String(req.user._id);
	const alreadyAdmin = isGroupAdmin(chat, targetId);

	if (!makeAdmin && chat.createdBy && String(chat.createdBy) === targetId) {
		throw new HttpError(403, 'Group creator cannot be dismissed as admin');
	}
	if (isSelf) {
		throw new HttpError(400, 'You cannot change your own admin status');
	}

	if (alreadyAdmin === makeAdmin) {
		await chat.populate('participants', partnerFields);
		return res.json({ success: true, chat: formatChat(chat, req.user._id) });
	}

	const target = await User.findById(targetId, 'name').lean();
	if (makeAdmin) chat.admins.push(targetId);
	else chat.admins = chat.admins.filter((a) => String(a) !== targetId);
	await chat.save();

	const content = makeAdmin
		? `${req.user.name} made ${target?.name || 'a member'} an admin`
		: `${req.user.name} dismissed ${target?.name || 'a member'} as admin`;
	const { message, dto: msgDto } = await sendSystemMessage({ chat, senderId: req.user._id, content, broadcast: false });
	const dto = await emitGroupUpdate(chat, message);
	emitMessageToChat(chat, req.user._id, msgDto);
	res.json({ success: true, chat: dto });
});

// GET /api/chats: my chats, newest activity first, each with its last message and how many messages I haven't read
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', partnerFields);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const directIds = chats.filter((c) => !c.isGroup).map((c) => c._id);
	const groupIds = chats.filter((c) => c.isGroup).map((c) => c._id);

	const [latest, unread] = await Promise.all([
		Message.aggregate([
			{ $match: { chat: { $in: chatIds } } },
			{ $sort: { createdAt: -1, _id: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					type: { $first: '$type' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					messageId: { $first: '$_id' },
					senderId: { $first: '$sender' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
				},
			},
		]),
		Message.aggregate([
			{
				$match: {
					chat: { $in: chatIds },
					sender: { $ne: me },
					type: { $ne: 'system' },
					$or: [
						...(directIds.length ? [{ chat: { $in: directIds }, status: { $ne: 'read' } }] : []),
						...(groupIds.length ? [{ chat: { $in: groupIds }, readBy: { $ne: me } }] : []),
					],
				},
			},
			{ $group: { _id: '$chat', count: { $sum: 1 } } },
		]),
	]);
	const latestBy = new Map(latest.map((m) => [String(m._id), m]));
	const unreadBy = new Map(unread.map((u) => [String(u._id), u.count]));

	res.json({
		success: true,
		chats: chats.map((chat) => {
			const last = latestBy.get(String(chat._id));
			return formatChat(chat, me, {
				lastMessage: last
					? {
							_id: String(last.messageId),
							content: last.content,
							type: last.type || 'text',
							hasAttachments: last.hasAttachments,
							senderId: String(last.senderId),
							status: last.status,
							createdAt: last.createdAt,
						}
					: null,
				unreadCount: unreadBy.get(String(chat._id)) || 0,
			});
		}),
	});
});

// GET /api/chats/:chatId
const getChat = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await chat.populate('participants', partnerFields);
	res.json({ success: true, chat: formatChat(chat, req.user._id) });
});

module.exports = { accessChat, createGroup, renameGroup, addMembers, removeMember, setMemberAdmin, listChats, getChat };
