const { Schema, model } = require('mongoose');

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// Matches one emoji component (pictograph or symbol, optional variation selector, optional skin tone),
// excluding standalone regional indicators (U+1F1E6-U+1F1FF) and standalone skin-tone modifiers (U+1F3FB-U+1F3FF).
const EMOJI_PART_RE =
	/^(?:(?![\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}])(?:\p{Extended_Pictographic}|[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{2194}-\u{21AA}\u{25AA}-\u{25FE}\u{2934}-\u{2935}\u{3030}\u{303D}\u{3297}\u{3299}\u{00A9}\u{00AE}\u{203C}\u{2049}\u{2122}\u{2139}\u{24C2}]))[\uFE0E\uFE0F]?[\u{1F3FB}-\u{1F3FF}]?[\uFE0E\uFE0F]?$/u;

/**
 * Validates that a value is a single Unicode emoji (including Unicode 15.1/16.0 code points,
 * skin tone modifiers, regional/subdivision flags, keycaps, and ZWJ sequences) independent of host ICU version.
 */
const isValidUnicodeEmoji = (value) => {
	if (typeof value !== 'string' || !value || value.length > 64 || /\s/.test(value)) return false;
	if (/^[\u{1F1E6}-\u{1F1FF}]{2}$/u.test(value)) return true;
	if (/^\u{1F3F4}[\u{E0061}-\u{E007A}]{2,10}\u{E007F}$/u.test(value)) return true;
	if (/^[#*0-9]\uFE0F?\u20E3$/u.test(value)) return true;
	const parts = value.split('\u200D');
	if (parts.length === 0 || parts.length > 10) return false;
	return parts.every((part) => EMOJI_PART_RE.test(part));
};

const messageReactionSchema = new Schema(
	{
		message_id: { type: Schema.Types.ObjectId, ref: 'Message', required: true },
		user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
		emoji: {
			type: String,
			required: true,
			maxlength: 64,
			validate: {
				validator: isValidUnicodeEmoji,
				message: 'Unsupported reaction emoji',
			},
		},
	},
	{
		timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
		toJSON: {
			virtuals: true,
			transform: (_doc, ret) => {
				ret.id = String(ret._id);
				delete ret.__v;
				return ret;
			},
		},
	}
);

// One reaction per user per message enforced at the database level
messageReactionSchema.index({ message_id: 1, user_id: 1 }, { unique: true });
messageReactionSchema.index({ message_id: 1, created_at: 1 });

module.exports = model('MessageReaction', messageReactionSchema);
module.exports.QUICK_REACTIONS = QUICK_REACTIONS;
module.exports.isValidUnicodeEmoji = isValidUnicodeEmoji;
