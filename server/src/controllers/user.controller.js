const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { emitToUser } = require('../socket/realtime');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const avatarStorage = multer.diskStorage({
	destination: UPLOAD_DIR,
	filename: (_req, file, cb) => {
		const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
		cb(null, `${crypto.randomUUID()}${ext}`);
	},
});
const ALLOWED_AVATAR = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const avatarUploadMiddleware = multer({
	storage: avatarStorage,
	limits: { fileSize: 5 * 1024 * 1024, files: 1 },
	fileFilter: (_req, file, cb) => (ALLOWED_AVATAR.has(file.mimetype) ? cb(null, true) : cb(new HttpError(400, 'Avatar must be an image (jpg, png, gif, webp)'))),
}).single('avatar');

const notifyPartnersProfile = async (userId) => {
	const chats = await Chat.find({ participants: userId }, { participants: 1 }).lean();
	const user = await User.findById(userId).lean();
	if (!user) return;
	const payload = { userId: String(userId), name: user.name, avatarUrl: user.avatarUrl || '', about: user.about || '', lastSeenAt: user.lastSeenAt };
	const partners = new Set();
	for (const c of chats) for (const p of c.participants) { const id = String(p); if (id !== String(userId)) partners.add(id); }
	for (const p of partners) emitToUser(p, 'profileUpdated', payload);
};

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	const users = await User.find(filter).sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

// PATCH /api/users/me { name?, about? }
const updateMe = asyncHandler(async (req, res) => {
	const updates = {};
	if (typeof req.body.name === 'string') {
		const name = req.body.name.trim();
		if (!name) throw new HttpError(400, 'Name cannot be empty');
		if (name.length > 60) throw new HttpError(400, 'Name is too long');
		updates.name = name;
	}
	if (typeof req.body.about === 'string') {
		const about = req.body.about.trim().slice(0, 140);
		updates.about = about;
	}
	const user = await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true });
	await notifyPartnersProfile(user._id);
	res.json({ success: true, user });
});

// POST /api/users/me/avatar (multipart: avatar)
const uploadAvatar = asyncHandler(async (req, res) => {
	if (!req.file) throw new HttpError(400, 'Please choose an image');
	const avatarUrl = `/uploads/${req.file.filename}`;
	const user = await User.findByIdAndUpdate(req.user._id, { $set: { avatarUrl } }, { new: true });
	await notifyPartnersProfile(user._id);
	res.json({ success: true, user });
});

module.exports = { searchUsers, updateMe, uploadAvatar, avatarUploadMiddleware, notifyPartnersProfile };
