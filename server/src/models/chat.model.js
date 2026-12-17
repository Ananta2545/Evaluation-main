const { Schema, model } = require('mongoose');

const userSettingsSchema = new Schema(
	{
		pinned: { type: Boolean, default: false },
		muted: { type: Boolean, default: false },
		archived: { type: Boolean, default: false },
	},
	{ _id: false }
);

// A one-to-one conversation. `pairKey` ("<smallerId>:<largerId>") makes a pair of people have exactly one chat,
// even if both press "new chat" at the same moment.
const chatSchema = new Schema(
	{
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [(v) => v.length === 2, 'A chat has exactly two participants'],
		},
		pairKey: { type: String, required: true, unique: true },
		// User-specific preferences; each map entry is keyed by that participant's user id.
		settings: { type: Map, of: userSettingsSchema, default: () => new Map() },
		// Bumped on every new message: the chat list is sorted by it
		lastActivityAt: { type: Date, default: Date.now },
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');

module.exports = model('Chat', chatSchema);
