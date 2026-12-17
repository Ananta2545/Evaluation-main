const { Schema, model } = require('mongoose');

const userSchema = new Schema(
	{
		name: { type: String, required: true, trim: true, maxlength: 60 },
		email: { type: String, required: true, unique: true, lowercase: true, trim: true },
		passwordHash: { type: String, required: true, select: false },
		avatarUrl: { type: String, default: '' },
		about: { type: String, default: 'Hey there! I am using Vedaz Chat.', maxlength: 140 },
		lastSeenAt: { type: Date, default: null },
		// End-to-end encryption (see docs/E2EE.md). The server only ever holds the PUBLIC key, and a backup of the private key
		// that the browser encrypted with a recovery passphrase the server never sees.
		publicKey: { type: String, default: null },
		keyBackup: {
			type: new Schema({ v: Number, salt: String, iterations: Number, iv: String, ct: String }, { _id: false }),
			default: null,
			select: false,
		},
		keyUpdatedAt: { type: Date, default: null },
	},
	{ timestamps: true }
);

userSchema.index({ name: 'text' });

userSchema.set('toJSON', {
	transform: (_doc, ret) => {
		delete ret.passwordHash;
		delete ret.__v;
		return ret;
	},
});

module.exports = model('User', userSchema);
