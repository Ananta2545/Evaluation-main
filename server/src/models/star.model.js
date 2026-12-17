const { Schema, model } = require('mongoose');

// "I starred this message". Kept apart from the message, so the other person in the chat never sees my stars.
// `chat` is copied from the message, so the starred list can keep only the chats I am still in.
const starSchema = new Schema(
	{
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		message: { type: Schema.Types.ObjectId, ref: 'Message', required: true },
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
	},
	{ timestamps: { createdAt: true, updatedAt: false } }
);

starSchema.index({ user: 1, message: 1 }, { unique: true });
starSchema.index({ user: 1, createdAt: -1, _id: -1 });

module.exports = model('Star', starSchema);
