const User = require('../models/user.model');
const HttpError = require('./httpError');

/**
 * Everyone must have published an encryption key before a chat can be made with them (or they can be added to a group):
 * a chat without it could not be encrypted. Also answers "does this person exist" with a 404.
 */
const requireKeys = async (userIds) => {
	const ids = [...new Set(userIds.map(String))];
	const users = await User.find({ _id: { $in: ids } }, { name: 1, publicKey: 1 }).lean();
	if (users.length !== ids.length) throw new HttpError(404, 'User not found');
	const without = users.filter((u) => !u.publicKey);
	if (without.length) throw new HttpError(409, `${without.map((u) => u.name).join(', ')} ${without.length > 1 ? "haven't" : "hasn't"} set up encryption yet: they need to open the app once`);
};

module.exports = { requireKeys };
