// Pure policy functions are shared with the dependency-free Node tests.
export const unreadTotal = (chats) => chats.reduce((sum, chat) => sum + (chat.unreadCount || 0), 0);
export const inboxTitle = (count, partner) => count > 0
  ? `(${count}) Vedaz Chat`
  : partner ? `${partner} · Vedaz Chat` : 'Vedaz Chat';

export const shouldNotify = ({ permission, visibility, senderId, ownId, muted = false }) =>
  permission === 'granted' && !muted && visibility === 'hidden' && !!ownId && senderId !== ownId;

// Bounded per-session deduplication, including duplicates of older messages.
export function rememberMessage(seen, id, limit = 1000) {
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > limit) seen.delete(seen.values().next().value);
  return true;
}
