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
	/** `system` is a notice about the chat itself ("Ann added Bob"): no sender bubble, no ticks */
	type?: 'text' | 'system';
	/** the text, encrypted: `content` of a text message is empty (see crypto/e2ee.ts) */
	enc?: Envelope | null;
	status: MessageStatus;
	createdAt: string;
}

export interface Partner extends User {
	online?: boolean;
}

export interface LastMessage {
	_id?: string;
	type?: 'text' | 'system';
	enc?: Envelope | null;
	content: string;
	hasAttachments: boolean;
	senderId: string;
	status: MessageStatus;
	createdAt: string;
}

/** An encrypted text: AES-GCM under the chat key of that epoch */
export interface Envelope {
	epoch: number;
	iv: string;
	ct: string;
}

export interface ChatSummary {
	/** the chat's current key epoch, and whether a new key must be made before anybody can send */
	keyEpoch?: number;
	needsRotation?: boolean;
	_id: string;
	isGroup?: boolean;
	/** one-to-one: the other person. Group: null */
	partner: Partner | null;
	/** groups only */
	name?: string;
	members?: User[];
	/** groups only: ids of the admins */
	admins?: string[];
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
