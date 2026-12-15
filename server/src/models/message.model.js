const { Schema, model } = require('mongoose');

// The only reactions the app offers. The server checks against this list, so a client cannot store anything else.
// Keep in sync with REACTION_EMOJIS in client/src/components/ConversationView.tsx (no shared package in this repo).
const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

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

// One person reacts with one emoji per message: changing a reaction replaces their entry, so it is keyed by person, not by _id
const reactionSchema = new Schema(
	{
		user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		emoji: { type: String, required: true, enum: REACTION_EMOJIS },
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
		// Bumped on every reaction change, so a client can ignore a slow reply that arrives after a newer update
		reactionsRev: { type: Number, default: 0 },
	},
	{ timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });

const Message = model('Message', messageSchema);

// Existing requires (`const Message = require('../models/message.model')`) keep working; the emoji list hangs off the model too
module.exports = Message;
module.exports.REACTION_EMOJIS = REACTION_EMOJIS;
