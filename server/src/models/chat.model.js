const { Schema, model } = require('mongoose');

const MAX_GROUP_MEMBERS = 50;

// The chat's message key for one epoch, wrapped (encrypted) for one member. The server cannot open it.
const wrappedKeySchema = new Schema(
	{
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		epoch: { type: Number, required: true },
		wrappedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		// The wrapper's public key at that moment: the recipient needs it to open the key even if the wrapper resets theirs later
		wrapperKey: { type: String, required: true },
		iv: { type: String, required: true },
		wrapped: { type: String, required: true },
	},
	{ _id: false }
);

// A conversation: either one-to-one, or a group.
//  - one-to-one: exactly two participants. `pairKey` ("<smallerId>:<largerId>") makes a pair of people have exactly one
//    chat, even if both press "new chat" at the same moment.
//  - group: 1..MAX_GROUP_MEMBERS participants (a group can shrink to one person), a name, and at least one admin while
//    it has members. Groups have no `pairKey`, so the unique index is sparse.
const chatSchema = new Schema(
	{
		isGroup: { type: Boolean, default: false },
		name: { type: String, trim: true, maxlength: 60 },
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [
				function (v) {
					return this.isGroup ? v.length >= 1 && v.length <= MAX_GROUP_MEMBERS : v.length === 2;
				},
				`A chat has exactly two participants, a group has up to ${MAX_GROUP_MEMBERS}`,
			],
		},
		admins: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: undefined },
		createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
		pairKey: { type: String, unique: true, sparse: true },
		// End-to-end encryption: messages are encrypted with a key per "epoch". A new epoch (new key) starts when the chat is
		// first used and whenever people join or leave (`needsRotation`: nobody may send until a member has made the new key).
		keyEpoch: { type: Number, default: 0 },
		needsRotation: { type: Boolean, default: false },
		keys: { type: [wrappedKeySchema], default: [], select: false },
		// Bumped on every new message: the chat list is sorted by it
		lastActivityAt: { type: Date, default: Date.now },
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');
chatSchema.statics.MAX_GROUP_MEMBERS = MAX_GROUP_MEMBERS;

module.exports = model('Chat', chatSchema);
