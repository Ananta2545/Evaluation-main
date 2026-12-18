export interface User {
	_id: string;
	name: string;
	email?: string;
	avatarUrl?: string;
	about?: string;
	lastSeenAt?: string | null;
}

export type MessageStatus = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

export interface Attachment {
	url: string;
	name?: string;
	kind?: 'image' | 'video' | 'audio' | 'file';
	mimetype?: string;
	size?: number;
}

export interface Reaction {
	emoji: string;
	count: number;
	/** user ids who chose this emoji */
	users: string[];
}

export interface ReplyTo {
	_id: string;
	sender: string;
	content: string;
	attachments?: Attachment[];
	deleted?: boolean;
}

export interface Message {
	_id: string;
	chat: string;
	/** the sender's user id */
	sender: string;
	content: string;
	attachments?: Attachment[];
	reactions?: Reaction[];
	replyTo?: ReplyTo | null;
	type?: 'text';
	status: MessageStatus;
	forwarded?: boolean;
	isStarred?: boolean;
	createdAt: string;
	/** set when the sender edited the text (B4); the bubble shows "edited" */
	editedAt?: string | null;
	isDeleted?: boolean;
	deletedAt?: string | null;
	deletedBy?: string | null;
	hiddenForViewer?: boolean;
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
	settings?: ChatSettings;
}

export interface ChatSettings {
	pinned: boolean;
	muted: boolean;
	archived: boolean;
}
