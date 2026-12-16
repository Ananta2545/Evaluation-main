const User = require('../models/user.model');
const asyncHandler = require('../utils/asyncHandler');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	// Presence belongs to a shared chat, not the public people picker.
	const users = await User.find(filter).select('-lastSeenAt').sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

module.exports = { searchUsers };
