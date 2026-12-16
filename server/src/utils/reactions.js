// The only reactions a message can carry. Keep in sync with client/src/components/MessageReactions.tsx.
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const isReaction = (emoji) => typeof emoji === 'string' && REACTIONS.includes(emoji);

module.exports = { REACTIONS, isReaction };
