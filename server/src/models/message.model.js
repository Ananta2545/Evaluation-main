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

const messageSchema = new Schema(
	{
		chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
		sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		content: { type: String, trim: true, maxlength: 4000, default: '' },
		attachments: { type: [attachmentSchema], default: [] },
		// Extension point: new kinds of message (reply, system notice, ...) get a new type
		type: { type: String, enum: ['text', 'system'], default: 'text' },
		// sent -> delivered (receiver's app has it) -> read (receiver opened the chat)
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
		// Group receipt tracking: `status` becomes 'read' only once every non-sender member is in `readBy`
		deliveredTo: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		readBy: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });
messageSchema.index({ chat: 1, readBy: 1 });

module.exports = model('Message', messageSchema);
