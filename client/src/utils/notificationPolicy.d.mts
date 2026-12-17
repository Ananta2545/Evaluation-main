export function unreadTotal(chats: ReadonlyArray<{ unreadCount?: number }>): number;
export function inboxTitle(count: number, partner?: string): string;
export function shouldNotify(state: {
  muted?: boolean;
  permission: NotificationPermission | 'unsupported';
  visibility: DocumentVisibilityState;
  senderId: string;
  ownId?: string;
}): boolean;
export function rememberMessage(seen: Set<string>, id: string, limit?: number): boolean;
