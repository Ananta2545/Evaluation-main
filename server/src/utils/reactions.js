// Curated quick-reaction emojis supported across server validation and client UI.
const ALLOWED_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const ALLOWED_SET = new Set(ALLOWED_REACTIONS);

const isAllowedReaction = (emoji) => typeof emoji === 'string' && ALLOWED_SET.has(emoji);

module.exports = { ALLOWED_REACTIONS, isAllowedReaction };
