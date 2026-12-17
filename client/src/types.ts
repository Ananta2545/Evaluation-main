
export interface User {
	_id: string;
	name: string;
	email?: string;
	avatarUrl?: string;
	about?: string;
	lastSeenAt?: string | null;
}

export type MessageStatus = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

export interface Reaction {
	user: string;
	emoji: ReactionEmoji;
}

export interface ReactionUpdate {
	chatId: string;
	messageId: string;
	reactions: Reaction[];
}

export interface Attachment {
	url: string;
	name?: string;
	kind?: 'image' | 'video' | 'audio' | 'file';
	mimetype?: string;
	size?: number;
}

export interface Message {
	_id: string;
	chat: string;
	/** the sender's user id */
	sender: string;
	content: string;
	attachments?: Attachment[];
	reactions?: Reaction[];
	type?: 'text';
	status: MessageStatus;
	createdAt: string;
}

export interface Partner extends User {
	online?: boolean;
}

export interface LastMessage {
	_id?: string;
	content: string;
	hasAttachments: boolean;
	senderId: string;
	status: MessageStatus;
	createdAt: string;
}

export interface ChatSummary {
	_id: string;
	partner: Partner | null;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
