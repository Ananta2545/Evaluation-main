const { Schema, model } = require('mongoose');

const memberSettingSchema = new Schema({
	user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
	pinnedAt: { type: Date, default: null },
	muted: { type: Boolean, default: false },
	archived: { type: Boolean, default: false },
}, { _id: false });

// A conversation. 1:1 chats use pairKey ("<smallerId>:<largerId>") for uniqueness.
// D1 extends this to group chats (isGroup=true, pairKey null).
const chatSchema = new Schema(
	{
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [(v) => Array.isArray(v) && v.length >= 2, 'A chat needs at least two participants'],
			required: true,
		},
		pairKey: { type: String, default: null },
		lastActivityAt: { type: Date, default: Date.now },
		// D1: group chat
		isGroup: { type: Boolean, default: false },
		name: { type: String, trim: true, default: '' },
		admins: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
		// C4: per-user settings
		userSettings: { type: [memberSettingSchema], default: [] },
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });
chatSchema.index({ pairKey: 1 }, { unique: true, sparse: true });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');

module.exports = model('Chat', chatSchema);
