import { Bell, Loader2, MessageCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import ChatList from '~/components/ChatList';
import { ConversationView } from '~/components/ConversationView';
import { NewChatDialog } from '~/components/NewChatDialog';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { useChatInbox } from '~/hooks/useChatInbox';
import { api } from '~/lib/api';
import type { ChatSummary, Message, User } from '~/types';
import { Button } from '~/components/ui/button';
import { toast } from 'sonner';

const TYPING_TIMEOUT_MS = 6000;

/** The whole app after login: the chat list on the left, the open chat on the right (one at a time on a phone) */
export const ChatsPage = () => {
	const { chatId } = useParams();
	const navigate = useNavigate();
	const { user, setUser } = useAuth();
	const { chats, loading, updateSettings } = useChatInbox(chatId);
	const [showNewChat, setShowNewChat] = useState(false);
	const [typing, setTyping] = useState<Record<string, boolean>>({});
	const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
	const [notificationPromptDismissed, setNotificationPromptDismissed] = useState(() => localStorage.getItem('vedaz-notification-prompt-dismissed') === 'true');

	// "typing…" in the chat list, for every chat (the open chat shows its own in the header)
	useSocketEvent<{ chatId: string }>('typing', ({ chatId: id }) => {
		setTyping((prev) => ({ ...prev, [id]: true }));
		setTimeout(() => setTyping((prev) => ({ ...prev, [id]: false })), TYPING_TIMEOUT_MS);
	});
	useSocketEvent<{ chatId: string }>('stopTyping', ({ chatId: id }) => setTyping((prev) => ({ ...prev, [id]: false })));
	useSocketEvent<{ chat: string }>('newMessageReceived', ({ chat: id }) => setTyping((prev) => ({ ...prev, [id]: false })));
	useSocketEvent<Message>('newMessageReceived', (message) => {
		if (document.visibilityState !== 'hidden' || message.chat === chatId || notificationPermission !== 'granted') return;
		const chat = chats.find((item: ChatSummary) => item._id === message.chat);
		if (!chat || chat.settings?.muted) return;
		const sender = chat?.partner?.name || 'New message';
		const body = message.content?.trim() || (message.attachments?.length ? 'Sent an attachment' : 'Sent a message');
		if (typeof Notification === 'undefined') return;
		let notification: Notification;
		try {
			notification = new Notification(sender, {
				body,
				icon: '/favicon.ico',
				tag: `vedaz-chat-${message.chat}`,
				data: { chatId: message.chat },
			});
		} catch {
			return;
		}
		notification.onclick = () => {
			window.focus();
			navigate(`/chats/${message.chat}`);
			notification.close();
		};
	});
	useSocketEvent<User>('profileUpdated', (changed) => {
		if (changed._id === user?._id) setUser(changed);
	});

	const fromList = chats.find((c: ChatSummary) => c._id === chatId);
	// a link to a chat that is not in the list (yet): ask the server
	const { data: fetched, isLoading: fetching, isError } = useQuery({
		queryKey: ['chat', chatId],
		queryFn: async () => (await api.get(`/chats/${chatId}`)).data.chat as ChatSummary,
		enabled: !!chatId && !loading && !fromList,
		retry: false,
	});
	const chat = fromList || fetched;

	useEffect(() => {
		const unread = chats.reduce((total: number, item: ChatSummary) => total + (item.settings?.muted ? 0 : item.unreadCount || 0), 0);
		const prefix = unread ? `(${unread}) ` : '';
		document.title = `${prefix}${chat?.partner?.name ? `${chat.partner.name} · ` : ''}Vedaz Chat`;
	}, [chat?.partner?.name, chats]);

	const enableNotifications = async () => {
		if (typeof Notification === 'undefined') {
			setNotificationPermission('unsupported');
			return;
		}
		try {
			const permission = await Notification.requestPermission();
			setNotificationPermission(permission);
			setNotificationPromptDismissed(true);
			localStorage.setItem('vedaz-notification-prompt-dismissed', 'true');
		} catch {
			setNotificationPermission('unsupported');
		}
	};

	const dismissNotificationPrompt = () => {
		setNotificationPromptDismissed(true);
		try { localStorage.setItem('vedaz-notification-prompt-dismissed', 'true'); } catch { /* storage may be unavailable */ }
	};

	return (
		<div className='flex h-[100dvh] w-full overflow-hidden bg-white'>
			<>
				<div className='flex min-h-0 w-full flex-col md:w-auto'>
					{notificationPermission === 'default' && !notificationPromptDismissed && (
						<div className='flex items-center gap-2 border-b border-purple-100 bg-purple-50 px-3 py-2 text-xs text-gray-700'>
							<Bell size={15} className='shrink-0 text-[#641368]' />
							<span className='flex-1'>Get notified when a new message arrives?</span>
							<Button size='sm' onClick={() => void enableNotifications()} className='h-7 px-2 text-xs'>Enable</Button>
							<button type='button' aria-label='Dismiss notification prompt' onClick={dismissNotificationPrompt} className='rounded p-1 text-gray-500 hover:bg-purple-100'><X size={14} /></button>
						</div>
						)}
					<ChatList chats={chats} loading={loading} typing={typing} onNewChat={() => setShowNewChat(true)} onUpdateSettings={(id, changes) => {
						void updateSettings(id, changes).catch((error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not update chat settings'));
					}} />
				</div>
			</>

			<main className={clsx('min-h-0 min-w-0 flex-1 flex-col', chatId ? 'fixed inset-0 z-[100] flex md:static md:z-auto' : 'hidden md:flex')}>
				{!chatId ? (
					<section className='flex h-full flex-1 flex-col items-center justify-center bg-[#F7F3FA] px-8 text-center'>
						<div className='flex h-20 w-20 items-center justify-center rounded-full bg-purple-100 text-[#641368]'>
							<MessageCircle size={36} />
						</div>
						<h2 className='mt-5 text-2xl font-light text-gray-800'>Your chats</h2>
						<p className='mt-2 max-w-sm text-sm text-gray-500'>Pick a chat on the left to read it, or start a new one.</p>
					</section>
				) : chat ? (
					<ConversationView key={chat._id} chat={chat} availableChats={chats} />
				) : loading || fetching ? (
					<div className='flex h-full items-center justify-center bg-[#F7F3FA]'>
						<Loader2 className='animate-spin text-purple-500' />
					</div>
				) : (
					<div className='flex h-full items-center justify-center bg-[#F7F3FA] text-sm text-gray-500'>{isError ? 'This chat does not exist' : ''}</div>
				)}
			</main>

			{showNewChat && <NewChatDialog onClose={() => setShowNewChat(false)} />}
		</div>
	);
};
