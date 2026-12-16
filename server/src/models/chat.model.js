const { Schema, model } = require('mongoose');

// A one-to-one conversation. `pairKey` ("<smallerId>:<largerId>") makes a pair of people have exactly one chat,
// even if both press "new chat" at the same moment.
const chatSchema = new Schema(
	{
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [(v) => v.length === 2, 'A chat has exactly two participants'],
		},
		pairKey: { type: String, required: true, unique: true },
		// Bumped on every new message: the chat list is sorted by it
		lastActivityAt: { type: Date, default: Date.now },
		// Per-user preferences: only returned for the current viewer, never exposed to the other participant
		pinnedBy: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			default: [],
		},
		mutedBy: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			default: [],
		},
		archivedBy: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			default: [],
		},
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');

module.exports = model('Chat', chatSchema);