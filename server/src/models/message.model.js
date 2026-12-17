
const { Schema, model } = require('mongoose');

const attachmentSchema = new Schema(
        {
            url: { type: String, required: true },
            name: { type: String },
            kind: { type: String, enum: ['image', 'video', 'audio', 'file'], default: 'file' },
            mimetype: { type: String },
            size: { type: Number },
        },
        {_id: false }
);

const reactionSchema = new Schema(
        {
            user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            emoji: { type: String, required: true },
        },
        {_id: false }
);

const messageSchema = new Schema(
        {
            chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
            sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
            content: { type: String, trim: true, maxlength: 4000, default: '' },
            attachments: { type: [attachmentSchema], default: [] },
            type: { type: String, enum: ['text'], default: 'text' },
            status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
            reactions: { type: [reactionSchema], default: [] },
        },
        {timestamps: true }
);

messageSchema.index({ chat: 1, createdAt: -1 });
messageSchema.index({ chat: 1, sender: 1, status: 1 });

module.exports = model('Message', messageSchema);
