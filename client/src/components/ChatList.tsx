import { CheckCheck, LogOut, MessageSquarePlus, Search, Users } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '~/context/AuthContext';
import { fileUrl } from '~/lib/api';
import type { ChatSummary } from '~/types';
import { formatListTime } from '~/utils/format';
import { KeyBackupBanner } from '~/components/KeyBackupBanner';
import { LogoutDialog } from '~/components/LogoutDialog';
import { useDecrypted } from '~/context/E2EEContext';
import type { LastMessage } from '~/types';
import { chatTitle } from '~/utils/chats';
import { previewOf } from '~/utils/messages';

type Filter = 'all' | 'unread';

interface ChatListProps {
	chats: ChatSummary[];
	loading: boolean;
	/** chats where somebody is typing right now: chat id -> id of the person typing */
	typing?: Record<string, string | undefined>;
	onNewChat: () => void;
	onNewGroup: () => void;
}

const TypingText = ({ who }: { who?: string }) => <span className='font-medium text-green-600'>{who ? `${who} is typing…` : 'typing…'}</span>;

// The last message of a chat, opened (it is stored encrypted)
const PreviewText = ({ chatId, last }: { chatId: string; last: LastMessage }) => {
	const { text, locked, pending } = useDecrypted(chatId, { _id: last._id, sender: last.senderId, enc: last.enc, content: last.content });
	return <>{locked ? '🔒 Message locked' : pending ? '…' : previewOf(text, last.hasAttachments)}</>;
};

const GroupAvatar = () => (
	<span className='flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-purple-100 text-[#641368]' aria-hidden>
		<Users size={24} />
	</span>
);

const UnreadBadge = ({ count }: { count?: number }) =>
	count ? (
		<span className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#641368] px-1.5 text-[11px] font-bold text-white'>{count > 99 ? '99+' : count}</span>
	) : null;

const Avatar = ({ src, alt }: { src?: string; alt: string }) => (
	<img
		src={src ? fileUrl(src) : '/assets/person.jpg'}
		alt={alt}
		className='h-12 w-12 shrink-0 rounded-full object-cover'
		onError={(e) => {
			e.currentTarget.src = '/assets/person.jpg';
		}}
	/>
);

const Row = ({
	avatar,
	title,
	time,
	subtitle,
	badge,
	active,
	onClick,
}: {
	avatar: React.ReactNode;
	title: React.ReactNode;
	time?: React.ReactNode;
	subtitle: React.ReactNode;
	badge?: React.ReactNode;
	active?: boolean;
	onClick: () => void;
}) => (
	<button type='button' onClick={onClick} className={`flex w-full items-center gap-3 px-3 text-left transition-colors hover:bg-gray-50 ${active ? 'bg-purple-50 hover:bg-purple-50' : ''}`}>
		{avatar}
		<div className='flex min-w-0 flex-1 flex-col justify-center border-b border-gray-100 py-3'>
			<div className='flex items-center justify-between gap-2'>
				<span className='truncate text-[16px] font-medium capitalize text-gray-900'>{title}</span>
				{time && <span className='shrink-0 text-xs text-gray-500'>{time}</span>}
			</div>
			<div className='mt-0.5 flex items-center justify-between gap-2'>
				<span className='flex min-w-0 items-center gap-1 truncate text-sm text-gray-500'>{subtitle}</span>
				{badge}
			</div>
		</div>
	</button>
);

let savedListScrollTop = 0;

const ChatList = ({ chats, loading, typing = {}, onNewChat, onNewGroup }: ChatListProps) => {
	const navigate = useNavigate();
	const { chatId } = useParams();
	const { user } = useAuth();
	const [loggingOut, setLoggingOut] = useState(false);
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState<Filter>('all');
	const listRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (listRef.current) listRef.current.scrollTop = savedListScrollTop;
	}, [chats.length > 0]);

	const unreadChats = chats.filter((c) => c.unreadCount).length;
	const q = query.trim().toLowerCase();
	const shown = useMemo(
		() => chats.filter((c) => (!q || chatTitle(c).toLowerCase().includes(q)) && (filter === 'all' || !!c.unreadCount)),
		[chats, q, filter]
	);
	const filters: { id: Filter; label: string; count?: number }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'unread', label: 'Unread', count: unreadChats },
	];

	return (
		<aside className={`${chatId ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]`}>
			<div className='flex items-center gap-2 px-4 pb-2 pt-4'>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Chats</h1>
				<button type='button' aria-label='New chat' title='New chat' onClick={onNewChat} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<MessageSquarePlus size={22} />
				</button>
				<button type='button' aria-label='New group' title='New group' onClick={onNewGroup} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<Users size={22} />
				</button>
				<button type='button' aria-label='Log out' title='Log out' onClick={() => setLoggingOut(true)} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<LogOut size={20} />
				</button>
			</div>

			<KeyBackupBanner />
			{loggingOut && <LogoutDialog onClose={() => setLoggingOut(false)} />}

			<div className='px-3 pb-2'>
				<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
					<Search size={18} />
					<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder='Search chats' aria-label='Search chats' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
				</label>
			</div>

			<div className='flex gap-2 overflow-x-auto px-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'>
				{filters.map((f) => (
					<button
						key={f.id}
						type='button'
						onClick={() => setFilter(f.id)}
						className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${filter === f.id ? 'bg-purple-100 text-[#641368]' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
					>
						{f.label}
						{!!f.count && <span className='rounded-full bg-[#641368] px-1.5 text-[11px] font-semibold leading-4 text-white'>{f.count}</span>}
					</button>
				))}
			</div>

			<div
				ref={listRef}
				onScroll={(e) => {
					savedListScrollTop = e.currentTarget.scrollTop;
				}}
				className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]'
			>
				{loading
					? Array.from({ length: 6 }).map((_, i) => (
							<div key={i} className='flex items-center gap-3 px-3 py-3'>
								<div className='h-12 w-12 animate-pulse rounded-full bg-gray-200' />
								<div className='flex-1 space-y-2'>
									<div className='h-3 w-1/2 animate-pulse rounded bg-gray-200' />
									<div className='h-3 w-3/4 animate-pulse rounded bg-gray-100' />
								</div>
							</div>
					  ))
					: shown.map((chat) => {
							const last = chat.lastMessage;
							const unread = chat.unreadCount || 0;
							const mine = !!last && last.senderId === user?._id;
							const system = last?.type === 'system';
							// in a group, say who wrote the last message
							const author = chat.isGroup && last && !mine && !system ? chat.members?.find((m) => m._id === last.senderId)?.name.split(' ')[0] : undefined;
							const typer = typing[chat._id] ? (chat.isGroup ? chat.members?.find((m) => m._id === typing[chat._id])?.name.split(' ')[0] : undefined) : undefined;
							return (
								<Row
									key={chat._id}
									active={chatId === chat._id}
									avatar={chat.isGroup ? <GroupAvatar /> : <Avatar src={chat.partner?.avatarUrl} alt={chat.partner?.name || 'User'} />}
									title={chatTitle(chat)}
									time={<span className={unread ? 'font-semibold text-[#641368]' : ''}>{formatListTime(last?.createdAt || chat.lastActivityAt)}</span>}
									subtitle={
										typing[chat._id] ? (
											<TypingText who={typer} />
										) : (
											<>
												{mine && last && !system && <CheckCheck size={16} className={`shrink-0 ${last.status === 'read' ? 'text-purple-500' : 'text-gray-400'}`} />}
												<span className={`truncate ${unread ? 'font-medium text-gray-800' : ''} ${system ? 'italic' : ''}`}>{author ? `${author}: ` : ''}{last ? <PreviewText chatId={chat._id} last={last} /> : 'No messages yet'}</span>
											</>
										)
									}
									badge={<UnreadBadge count={unread} />}
									onClick={() => navigate(`/chats/${chat._id}`)}
								/>
							);
					  })}

				{!loading && shown.length === 0 && (
					<div className='px-6 py-16 text-center'>
						<p className='text-sm text-gray-500'>{q || filter === 'unread' ? 'No chats match' : 'No chats here yet'}</p>
						{!q && filter === 'all' && (
							<button type='button' onClick={onNewChat} className='mt-4 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7a1a7e]'>
								Start a chat
							</button>
						)}
					</div>
				)}
			</div>
		</aside>
	);
};

export default ChatList;
