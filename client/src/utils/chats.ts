import type { ChatSummary, User } from '~/types';

/** What to call a chat: the group's name, or the other person's name */
export const chatTitle = (chat: Pick<ChatSummary, 'isGroup' | 'name' | 'partner'>) => (chat.isGroup ? chat.name || 'Group' : chat.partner?.name || 'Deleted user');

/** A group's members, the signed-in person first, then by name */
export const sortedMembers = (chat: ChatSummary, meId?: string): User[] =>
	[...(chat.members ?? [])].sort((a, b) => (a._id === meId ? -1 : b._id === meId ? 1 : a.name.localeCompare(b.name)));

export const isAdminOf = (chat: ChatSummary, userId?: string) => !!userId && !!chat.admins?.includes(userId);

/** "Ann, Bob, You": the line under a group's name */
export const memberLine = (chat: ChatSummary, meId?: string) =>
	sortedMembers(chat, meId)
		.map((m) => (m._id === meId ? 'You' : m.name.split(' ')[0]))
		.join(', ');
