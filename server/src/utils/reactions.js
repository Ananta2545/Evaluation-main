const HttpError = require('./httpError');

const graphemeSegmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * Validates that a reaction is a single emoji grapheme (blocks plain text, multi-emoji strings, and oversized input).
 */
const isValidReactionEmoji = (value) => {
	if (typeof value !== 'string' || !value || value.length > 32) return false;
	if (/\s/.test(value)) return false;
	const segments = [...graphemeSegmenter.segment(value)];
	if (segments.length !== 1) return false;
	return /\p{Extended_Pictographic}/u.test(value) || (/\p{Emoji}/u.test(value) && /\u20E3/.test(value));
};

const parseReactionEmoji = (emoji) => {
	if (emoji === undefined) throw new HttpError(400, 'Emoji is required (or null to remove)');
	if (emoji === null || emoji === '') return null;
	if (!isValidReactionEmoji(emoji)) throw new HttpError(400, 'Invalid reaction emoji');
	return emoji;
};

const formatReactions = (reactions = []) =>
	reactions.map((r) => ({
		user: String(r.user?._id || r.user),
		emoji: r.emoji,
	}));

module.exports = { isValidReactionEmoji, parseReactionEmoji, formatReactions };
