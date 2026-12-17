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
	type?: 'text';
	status: MessageStatus;
	createdAt: string;
}

/** Why the server refused an event (docs/ARCHITECTURE.md, "Limits and abuse protection") */
export type RefusalCode = 'EMPTY' | 'TOO_LONG' | 'NOT_FOUND' | 'RATE_LIMITED' | 'DUPLICATE' | 'MUTED' | 'SERVER_ERROR';

/** The server's answer (ack) to `newMessage`. `error` is a sentence that can be shown as is */
export interface SendAck {
	ok: boolean;
	code?: RefusalCode;
	error?: string;
	/** when it is worth trying again */
	retryAfterMs?: number;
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
