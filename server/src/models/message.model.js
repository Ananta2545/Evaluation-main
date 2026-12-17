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
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		emoji: { type: String, required: true, maxlength: 16 },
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
		// sent -> delivered (receiver's app has it) -> read (receiver opened the chat / all recipients for groups)
		status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
		deliveredTo: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		readBy: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		replyTo: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
		reactions: { type: [reactionSchema], default: [] },
		editedAt: { type: Date, default: null },
		deletedFor: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		deletedForEveryone: { type: Boolean, default: false },
		starredBy: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
		forwardedFrom: { type: Schema.Types.ObjectId, ref: 'User', default: null },
		// D3: optional end-to-end encryption envelope (ciphertext only). When encrypted, content/attachments are empty.
		encrypted: {
			type: new Schema({
				v: { type: Number, default: 1 },
				alg: { type: String, default: 'AES-GCM' },
				iv: { type: String, default: '' },
				ciphertext: { type: String, default: '' },
				keyId: { type: String, default: '' },
			}, { _id: false }),
			default: null,
		},
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });
messageSchema.index({ chat: 1, deletedFor: 1, createdAt: -1 });
messageSchema.index({ chat: 1, content: 'text' });

module.exports = model('Message', messageSchema);


