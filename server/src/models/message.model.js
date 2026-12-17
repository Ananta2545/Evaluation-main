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
		emoji: { type: String, required: true },
		userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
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
		// B1: reply
		replyTo: {
			_id: { type: Schema.Types.ObjectId },
			content: { type: String, default: '' },
			sender: { type: Schema.Types.ObjectId, ref: 'User' },
		},
		// B2: reactions — one entry per user (enforced in the service)
		reactions: { type: [reactionSchema], default: [] },
		// B4: edit
		editedAt: { type: Date, default: null },
		// B3: delete for everyone
		deletedForEveryone: { type: Boolean, default: false },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });
messageSchema.index({ chat: 1, content: 'text' });

module.exports = model('Message', messageSchema);
