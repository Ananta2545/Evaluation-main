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
	forwarded?: boolean;
	/** only for me; a socket event leaves it out, which means "unchanged" */
	starred?: boolean;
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

export interface StarredItem {
	starId: string;
	starredAt: string;
	message: Message;
	chat: { _id: string; partner: Pick<Partner, '_id' | 'name' | 'avatarUrl'> | null };
}

export interface MessageStarredEvent {
	messageId: string;
	chatId: string;
	starred: boolean;
}

export interface ForwardTarget {
	chatId: string;
	/** made in the browser with makeMessageId(), reused on retry */
	id: string;
}
