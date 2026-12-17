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
	user: string;
	emoji: string;
}

export interface ReplyRef {
	_id: string;
	sender: string;
	content: string;
	attachments?: Attachment[];
	deletedForEveryone?: boolean;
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
	editedAt?: string | null;
	deletedForEveryone?: boolean;
	reactions?: Reaction[];
	starredBy?: string[];
	forwardedFrom?: string | null;
	replyTo?: ReplyRef | string | null;
	encrypted?: { v: number; alg: string; iv: string; ciphertext: string; keyId?: string } | null;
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
	deletedForEveryone?: boolean;
}

export interface ChatSummary {
	_id: string;
	partner: Partner | null;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
	// C4
	pinnedAt?: string | null;
	muted?: boolean;
	archived?: boolean;
	// D1
	isGroup?: boolean;
	name?: string;
	admins?: string[];
	createdBy?: string | null;
	participants?: Array<{ _id: string; name: string; avatarUrl?: string; online?: boolean }>;
}

