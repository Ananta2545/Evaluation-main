const fs = require('fs/promises');
const path = require('path');
const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { partnerIdsOf } = require('../utils/chatAccess');
const { emitToUser } = require('../socket/realtime');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const unlinkQuietly = async (filePath) => {
	if (!filePath) return;
	try {
		await fs.unlink(filePath);
	} catch (err) {
		if (err.code !== 'ENOENT') console.error('[upload] cleanup failed:', err.message);
	}
};

const removeLocalUpload = async (url) => {
	if (typeof url !== 'string' || !url.startsWith('/uploads/')) return;
	const filename = path.basename(url);
	if (!filename || filename === '.' || filename === '..') return;
	await unlinkQuietly(path.join(UPLOAD_DIR, filename));
};

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	const users = await User.find(filter).sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

// Update my profile (name, about, avatar). PATCH /api/users/me
const updateMe = asyncHandler(async (req, res) => {
	const body = req.body || {};
	const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
	const hasAbout = Object.prototype.hasOwnProperty.call(body, 'about');
	const removeAvatar = body.removeAvatar === true || body.removeAvatar === 'true';

	const updates = {};

	if (hasName) {
		const name = String(body.name ?? '').trim();
		if (!name || name.length > 60) {
			await unlinkQuietly(req.file?.path);
			throw new HttpError(400, 'Please enter your name (up to 60 characters)');
		}
		if (name !== req.user.name) updates.name = name;
	}

	if (hasAbout) {
		const about = String(body.about ?? '').trim();
		if (about.length > 140) {
			await unlinkQuietly(req.file?.path);
			throw new HttpError(400, 'About must be at most 140 characters');
		}
		if (about !== req.user.about) updates.about = about;
	}

	if (req.file) {
		updates.avatarUrl = `/uploads/${req.file.filename}`;
	} else if (removeAvatar && req.user.avatarUrl) {
		updates.avatarUrl = '';
	}

	if (Object.keys(updates).length === 0) {
		return res.json({ success: true, user: req.user });
	}

	const previousAvatarUrl = req.user.avatarUrl;
	let user;
	try {
		user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true, runValidators: true });
	} catch (err) {
		await unlinkQuietly(req.file?.path);
		throw err;
	}

	if (!user) {
		await unlinkQuietly(req.file?.path);
		throw new HttpError(404, 'User not found');
	}

	if (updates.avatarUrl !== undefined && previousAvatarUrl) {
		await removeLocalUpload(previousAvatarUrl);
	}

	const profilePayload = {
		_id: String(user._id),
		name: user.name,
		avatarUrl: user.avatarUrl || '',
		about: user.about || '',
	};
	const recipients = new Set([...(await partnerIdsOf(user._id)), String(user._id)]);
	recipients.forEach((id) => emitToUser(id, 'profileUpdated', profilePayload));

	res.json({ success: true, user });
});

module.exports = { searchUsers, updateMe };
