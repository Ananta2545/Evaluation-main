const { Schema, model } = require('mongoose');

const attachmentSchema = new Schema(
	{
		url: { type: String, required: true },
		name: { type: String },
		// image | video | audio | file, so the chat knows how to show it
		kind: { type: String, enum: ['image', 'video', 'audio', 'file'], default: 'file' },
		mimetype: { type: String },
		size: { type: Number },
	},
	{ _id: false }
);

// The emojis a person can react with. A short fixed list keeps validation simple and the picker small.
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// One reaction per person per message: setting a new one replaces the old one (see messageService.setReaction)
const reactionSchema = new Schema(
	{
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		emoji: { type: String, enum: REACTION_EMOJIS, required: true },
	},
	{ _id: false }
);

const messageSchema = new Schema(
	{
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
		sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		content: { type: String, trim: true, maxlength: 4000, default: '' },
		attachments: { type: [attachmentSchema], default: [] },
		// Extension point: new kinds of message (reply, system notice, ...) get a new type
		type: { type: String, enum: ['text'], default: 'text' },
		// sent -> delivered (receiver's app has it) -> read (receiver opened the chat)
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
		reactions: { type: [reactionSchema], default: [] },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });

module.exports = model('Message', messageSchema);
module.exports.REACTION_EMOJIS = REACTION_EMOJIS;
