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

const reactionSchema = new Schema(
	{
		// One entry per emoji; `users` is who chose it (one reaction per person is enforced in the service)
		emoji: { type: String, required: true, trim: true, maxlength: 16 },
		users: [{ type: Schema.Types.ObjectId, ref: 'User' }],
	},
	{ _id: false }
);

const messageSchema = new Schema(
	{
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
		sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		content: { type: String, trim: true, maxlength: 4000, default: '' },
		attachments: { type: [attachmentSchema], default: [] },
		reactions: { type: [reactionSchema], default: [] },
		replyTo: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
		// Set by message deletion (B3); reply previews show "Message deleted" when either flag is set
		deletedAt: { type: Date, default: null },
		isDeleted: { type: Boolean, default: false },
		// Extension point: new kinds of message (reply, system notice, ...) get a new type
		type: { type: String, enum: ['text'], default: 'text' },
		// sent -> delivered (receiver's app has it) -> read (receiver opened the chat)
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });

module.exports = model('Message', messageSchema);
