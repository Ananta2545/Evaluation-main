const { Schema, model } = require('mongoose');

// A 1-to-1 or group conversation. For 1-to-1 chats, `pairKey` ("<smallerId>:<largerId>") keeps one chat per pair.
const chatSchema = new Schema(
	{
		isGroup: { type: Boolean, default: false },
		name: {
			type: String,
			trim: true,
			maxlength: 80,
			required: function () {
				return Boolean(this.isGroup);
			},
		},
		participants: {
			type: [{ type: Schema.Types.ObjectId, ref: 'User' }],
			validate: [
				function (v) {
					if (this.isGroup) return v.length >= 1;
					return v.length === 2;
				},
				'Invalid number of chat participants',
			],
		},
		admins: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
		pairKey: {
			type: String,
			required: function () {
				return !this.isGroup;
			},
			unique: true,
			sparse: true,
		},
		// Bumped on every new message: the chat list is sorted by it
		lastActivityAt: { type: Date, default: Date.now },
	},
	{ timestamps: true }
);

chatSchema.index({ participants: 1, lastActivityAt: -1 });

chatSchema.statics.makePairKey = (a, b) => [String(a), String(b)].sort().join(':');

module.exports = model('Chat', chatSchema);
