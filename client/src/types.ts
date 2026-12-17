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

export interface Message {
	_id: string;
	chat: string;
	/** the sender's user id */
	sender: string;
	content: string;
	attachments?: Attachment[];
	type?: 'text' | 'system';
	status: MessageStatus;
	createdAt: string;
}

export interface Partner extends User {
	online?: boolean;
}

export interface LastMessage {
	_id?: string;
	content: string;
	type?: 'text' | 'system';
	hasAttachments: boolean;
	senderId: string;
	status: MessageStatus;
	createdAt: string;
}

export interface ChatSummary {
	_id: string;
	isGroup?: boolean;
	name?: string;
	participants?: Partner[];
	admins?: string[];
	createdBy?: string | null;
	partner: Partner | null;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
