const fs = require('fs');
const path = require('path');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { emitToUser } = require('../socket/realtime');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	const users = await User.find(filter).sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

// PATCH /api/users/me (multipart: name, about, avatar?)
const updateMe = asyncHandler(async (req, res) => {
	const name = String(req.body.name ?? '').trim();
	const about = String(req.body.about ?? '').trim();
	if (!name) throw new HttpError(400, 'Name is required');
	if (name.length > 60) throw new HttpError(400, 'Name is too long (max 60 characters)');
	if (about.length > 140) throw new HttpError(400, 'About is too long (max 140 characters)');

	const user = await User.findById(req.user._id);
	if (!user) throw new HttpError(404, 'User not found');

	const oldAvatarUrl = user.avatarUrl || '';
	user.name = name;
	user.about = about;
	if (req.file) {
		user.avatarUrl = `/uploads/${req.file.filename}`;
	}
	await user.save();

	// remove old uploaded avatar file (only local uploads we own)
	if (req.file && oldAvatarUrl.startsWith('/uploads/')) {
		const oldName = path.basename(oldAvatarUrl);
		const oldPath = path.join(UPLOAD_DIR, oldName);
		fs.promises.unlink(oldPath).catch(() => {});
	}

	const payload = {
		_id: String(user._id),
		name: user.name,
		email: user.email,
		avatarUrl: user.avatarUrl,
		about: user.about,
		lastSeenAt: user.lastSeenAt,
	};

	// notify this user's other tabs and all chat partners live
	emitToUser(user._id, 'profileUpdated', payload);
	const chats = await Chat.find({ participants: user._id }, { participants: 1 }).lean();
	for (const chat of chats) {
		const partnerId = String(chat.participants.find((p) => String(p) !== String(user._id)));
		if (partnerId) emitToUser(partnerId, 'profileUpdated', payload);
	}

	res.json({ success: true, user: payload });
});

module.exports = { searchUsers, updateMe };
