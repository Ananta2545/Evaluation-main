const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor, otherParticipant } = require('../utils/chatAccess');
const { isOnline, emitToUser } = require('../socket/realtime');
const { toMessageDto } = require('../utils/messageDto');

const partnerFields = 'name avatarUrl about lastSeenAt';

const settingFor = (chat, userId) => (chat.userSettings || []).find((s) => String(s.user) === String(userId)) || { pinnedAt: null, muted: false, archived: false };
const emitToChat = (chat, event, payload) => { for (const p of chat.participants) emitToUser(p, event, payload); };

const withPartner = (chat, viewerId, extra = {}) => {
	const me = String(viewerId);
	const setting = settingFor(chat, viewerId);
	if (chat.isGroup) {
		const members = (chat.participants || []).map((p) => (p && p._id ? { _id: String(p._id), name: p.name, avatarUrl: p.avatarUrl || '', online: isOnline(p._id) } : { _id: String(p), name: 'User' }));
		return {
			_id: String(chat._id),
			isGroup: true,
			name: chat.name || 'Group',
			admins: (chat.admins || []).map((a) => String(a._id || a)),
			createdBy: chat.createdBy ? String(chat.createdBy._id || chat.createdBy) : null,
			participants: members,
			partner: null,
			lastActivityAt: chat.lastActivityAt,
			createdAt: chat.createdAt,
			pinnedAt: setting.pinnedAt || null,
			muted: !!setting.muted,
			archived: !!setting.archived,
			...extra,
		};
	}
	const partner = (chat.participants || []).find((p) => String(p._id || p) !== me);
	return {
		_id: String(chat._id),
		isGroup: false,
		partner: partner ? { ...(partner.toJSON ? partner.toJSON() : partner), online: isOnline(partner._id || partner) } : null,
		lastActivityAt: chat.lastActivityAt,
		createdAt: chat.createdAt,
		pinnedAt: setting.pinnedAt || null,
		muted: !!setting.muted,
		archived: !!setting.archived,
		...extra,
	};
};

// POST /api/chats { userId }: opens/creates 1:1 chat
const accessChat = asyncHandler(async (req, res) => {
	const { userId } = req.body;
	if (!isId(userId)) throw new HttpError(400, 'A valid user id is required');
	if (String(userId) === String(req.user._id)) throw new HttpError(400, "You can't chat with yourself");
	if (!(await User.exists({ _id: userId }))) throw new HttpError(404, 'User not found');

	const pairKey = Chat.makePairKey(req.user._id, userId);
	let created = false;
	let chat = await Chat.findOne({ pairKey, isGroup: false });
	if (!chat) {
		try {
			chat = await Chat.create({ participants: [req.user._id, userId], pairKey, isGroup: false });
			created = true;
		} catch (err) {
			if (err.code !== 11000) throw err;
			chat = await Chat.findOne({ pairKey });
		}
	}
	await chat.populate('participants', partnerFields);
	res.status(created ? 201 : 200).json({ success: true, chat: withPartner(chat, req.user._id) });
});

// POST /api/chats/group { name, memberIds: [] }
const createGroupChat = asyncHandler(async (req, res) => {
	const name = String(req.body.name || '').trim().slice(0, 80);
	const memberIds = Array.isArray(req.body.memberIds) ? [...new Set(req.body.memberIds.map(String))] : [];
	if (!name) throw new HttpError(400, 'Group name is required');
	const allIds = [...new Set([String(req.user._id), ...memberIds])];
	if (allIds.length < 3) throw new HttpError(400, 'A group needs at least 3 members (including you)');
	if (allIds.some((id) => !isId(id))) throw new HttpError(400, 'Invalid member id');
	const users = await User.find({ _id: { $in: allIds } }, { _id: 1 }).lean();
	if (users.length !== allIds.length) throw new HttpError(400, 'One or more members not found');
	const chat = await Chat.create({ participants: allIds, isGroup: true, name, admins: [req.user._id], createdBy: req.user._id, pairKey: null });
	await chat.populate('participants', partnerFields);
	const dto = withPartner(chat, req.user._id);
	for (const p of allIds) emitToUser(p, 'chatCreated', { chat: withPartner(chat, p) });
	// system message
	const sys = await Message.create({ chat: chat._id, sender: req.user._id, content: `created group "${name}"`, type: 'system' });
	emitToChat(chat, 'newMessageReceived', toMessageDto(sys));
	res.status(201).json({ success: true, chat: dto });
});

// GET /api/chats
const listChats = asyncHandler(async (req, res) => {
	const me = new mongoose.Types.ObjectId(String(req.user._id));
	const chats = await Chat.find({ participants: me }).sort({ lastActivityAt: -1 }).populate('participants', partnerFields);
	if (!chats.length) return res.json({ success: true, chats: [] });

	const chatIds = chats.map((c) => c._id);
	const [latest, unread] = await Promise.all([
		Message.aggregate([
			{ $match: { chat: { $in: chatIds }, deletedFor: { $ne: me } } },
			{ $sort: { createdAt: -1 } },
			{
				$group: {
					_id: '$chat',
					content: { $first: '$content' },
					hasAttachments: { $first: { $gt: [{ $size: { $ifNull: ['$attachments', []] } }, 0] } },
					deletedForEveryone: { $first: '$deletedForEveryone' },
					messageId: { $first: '$_id' },
					senderId: { $first: '$sender' },
					status: { $first: '$status' },
					createdAt: { $first: '$createdAt' },
					type: { $first: '$type' },
				},
			},
		]),
		Message.aggregate([
			{ $match: { chat: { $in: chatIds }, sender: { $ne: me }, status: { $ne: 'read' }, deletedFor: { $ne: me }, deletedForEveryone: { $ne: true } } },
			{ $group: { _id: '$chat', count: { $sum: 1 } } },
		]),
	]);
	const latestBy = new Map(latest.map((m) => [String(m._id), m]));
	const unreadBy = new Map(unread.map((u) => [String(u._id), u.count]));

	const mapped = chats.map((chat) => {
		const last = latestBy.get(String(chat._id));
		const deleted = !!last?.deletedForEveryone;
		return withPartner(chat, me, {
			lastMessage: last
				? { _id: String(last.messageId), content: deleted ? '' : (last.content || ''), hasAttachments: deleted ? false : !!last.hasAttachments, senderId: String(last.senderId), status: last.status, createdAt: last.createdAt, deletedForEveryone: deleted, type: last.type || 'text' }
				: null,
			unreadCount: unreadBy.get(String(chat._id)) || 0,
		});
	});
	// C4: pinned first, then recent
	mapped.sort((a, b) => {
		const ap = a.pinnedAt ? new Date(a.pinnedAt).getTime() : 0;
		const bp = b.pinnedAt ? new Date(b.pinnedAt).getTime() : 0;
		if (ap !== bp) return bp - ap;
		return new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
	});
	res.json({ success: true, chats: mapped });
});

// GET /api/chats/:chatId
const getChat = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	await chat.populate('participants', partnerFields);
	res.json({ success: true, chat: withPartner(chat, req.user._id) });
});

// PATCH /api/chats/:chatId/settings  { pinned?, muted?, archived? }
const updateChatSettings = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const uid = String(req.user._id);
	let entry = (chat.userSettings || []).find((s) => String(s.user) === uid);
	if (!entry) { chat.userSettings.push({ user: req.user._id, pinnedAt: null, muted: false, archived: false }); entry = chat.userSettings[chat.userSettings.length - 1]; }
	if (typeof req.body.pinned === 'boolean') entry.pinnedAt = req.body.pinned ? new Date() : null;
	if (typeof req.body.muted === 'boolean') entry.muted = req.body.muted;
	if (typeof req.body.archived === 'boolean') entry.archived = req.body.archived;
	await chat.save();
	await chat.populate('participants', partnerFields);
	res.json({ success: true, chat: withPartner(chat, req.user._id) });
});

// D1 group management
const requireGroupAdmin = (chat, userId) => {
	if (!chat.isGroup) throw new HttpError(400, 'Not a group chat');
	const isAdmin = (chat.admins || []).some((a) => String(a) === String(userId));
	if (!isAdmin) throw new HttpError(403, 'Only admins can do that');
};

const renameGroup = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	requireGroupAdmin(chat, req.user._id);
	const name = String(req.body.name || '').trim().slice(0, 80);
	if (!name) throw new HttpError(400, 'Name is required');
	chat.name = name;
	await chat.save();
	const sys = await Message.create({ chat: chat._id, sender: req.user._id, content: `renamed group to "${name}"`, type: 'system' });
	emitToChat(chat, 'chatUpdated', { chatId: String(chat._id), name });
	emitToChat(chat, 'newMessageReceived', toMessageDto(sys));
	res.json({ success: true });
});

const addGroupMembers = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	requireGroupAdmin(chat, req.user._id);
	const memberIds = Array.isArray(req.body.memberIds) ? memberIds.map(String) : [];
	const toAdd = memberIds.filter((id) => isId(id) && !chat.participants.some((p) => String(p) === id));
	if (!toAdd.length) throw new HttpError(400, 'No new members to add');
	const users = await User.find({ _id: { $in: toAdd } }, { _id: 1, name: 1 }).lean();
	if (!users.length) throw new HttpError(400, 'Users not found');
	for (const u of users) chat.participants.push(u._id);
	await chat.save();
	const sys = await Message.create({ chat: chat._id, sender: req.user._id, content: `added ${users.map((u)=>u.name).join(', ')}`, type: 'system' });
	emitToChat(chat, 'chatUpdated', { chatId: String(chat._id), participants: chat.participants.map(String) });
	emitToChat(chat, 'newMessageReceived', toMessageDto(sys));
	res.json({ success: true });
});

const removeGroupMember = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	requireGroupAdmin(chat, req.user._id);
	const memberId = String(req.params.memberId);
	if (!chat.participants.some((p) => String(p) === memberId)) throw new HttpError(404, 'Member not in group');
	if (String(chat.createdBy) === memberId) throw new HttpError(400, 'Cannot remove group creator');
	chat.participants = chat.participants.filter((p) => String(p) !== memberId);
	chat.admins = (chat.admins || []).filter((a) => String(a) !== memberId);
	await chat.save();
	const user = await User.findById(memberId, { name: 1 }).lean();
	const sys = await Message.create({ chat: chat._id, sender: req.user._id, content: `removed ${user?.name || 'a member'}`, type: 'system' });
	emitToChat(chat, 'chatUpdated', { chatId: String(chat._id), participants: chat.participants.map(String) });
	emitToChat(chat, 'newMessageReceived', toMessageDto(sys));
	res.json({ success: true });
});

const leaveGroup = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	if (!chat.isGroup) throw new HttpError(400, 'Not a group chat');
	const uid = String(req.user._id);
	chat.participants = chat.participants.filter((p) => String(p) !== uid);
	chat.admins = (chat.admins || []).filter((a) => String(a) !== uid);
	await chat.save();
	const sys = await Message.create({ chat: chat._id, sender: req.user._id, content: 'left the group', type: 'system' });
	emitToChat(chat, 'chatUpdated', { chatId: String(chat._id), participants: chat.participants.map(String) });
	emitToChat(chat, 'newMessageReceived', toMessageDto(sys));
	res.json({ success: true });
});

module.exports = { accessChat, listChats, getChat, otherParticipant, createGroupChat, updateChatSettings, renameGroup, addGroupMembers, removeGroupMember, leaveGroup };
