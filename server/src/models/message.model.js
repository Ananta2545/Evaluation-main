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
		// Extension point: new kinds of message (reply, ...) get a new type.
		// `system` is a notice written by the server about the chat itself ("Ann added Bob"); it has no ticks.
		type: { type: String, enum: ['text', 'system'], default: 'text' },
		// sent -> delivered -> read. In a group this is the status for *everyone*: it only reaches "delivered" or "read"
		// when every recipient has delivered / read it (see messageService.advanceStatus)
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
		// Who the message was sent to: the other members of the chat *at that moment*. A member who joins a group later
		// is not in the list, so they never see (or block the ticks of) older messages.
		recipients: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		deliveredTo: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		readBy: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });
messageSchema.index({ chat: 1, recipients: 1 });

module.exports = model('Message', messageSchema);
