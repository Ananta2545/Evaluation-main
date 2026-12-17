import { Archive, Bell, BellOff, CheckCheck, LogOut, MessageSquarePlus, Pin, Search } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '~/context/AuthContext';
import { fileUrl } from '~/lib/api';
import type { ChatPreferencesPatch, ChatSummary } from '~/types';
import { formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';

type Filter = 'all' | 'unread' | 'archived';

interface ChatListProps {
	chats: ChatSummary[];
	loading: boolean;
	/** chats whose partner is typing right now */
	typing?: Record<string, boolean>;
	onNewChat: () => void;
	onUpdatePreferences?: (chatId: string, patch: ChatPreferencesPatch) => Promise<void> | void;
}

const TypingText = () => <span className='font-medium text-green-600'>typing…</span>;

const UnreadBadge = ({ count, muted }: { count?: number; muted?: boolean }) =>
	count && !muted ? (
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
	actions,
	active,
	onClick,
}: {
	avatar: React.ReactNode;
	title: React.ReactNode;
	time?: React.ReactNode;
	subtitle: React.ReactNode;
	badge?: React.ReactNode;
	actions?: React.ReactNode;
	active?: boolean;
	onClick: () => void;
}) => (
	<div className={`group flex w-full items-center gap-2 px-3 transition-colors hover:bg-gray-50 ${active ? 'bg-purple-50 hover:bg-purple-50' : ''}`}>
		<button type='button' onClick={onClick} className='flex min-w-0 flex-1 items-center gap-3 text-left'>
			{avatar}
			<div className='flex min-w-0 flex-1 flex-col justify-center border-b border-gray-100 py-3'>
				<div className='flex items-center justify-between gap-2'>
					<span className='flex min-w-0 items-center gap-1.5 truncate text-[16px] font-medium capitalize text-gray-900'>{title}</span>
					{time && <span className='shrink-0 text-xs text-gray-500'>{time}</span>}
				</div>
				<div className='mt-0.5 flex items-center justify-between gap-2'>
					<span className='flex min-w-0 items-center gap-1 truncate text-sm text-gray-500'>{subtitle}</span>
					{badge}
				</div>
			</div>
		</button>
		{actions && <div className='flex shrink-0 items-center gap-1 border-b border-gray-100 py-3'>{actions}</div>}
	</div>
);

let savedListScrollTop = 0;

const ChatList = ({ chats, loading, typing = {}, onNewChat, onUpdatePreferences }: ChatListProps) => {
	const navigate = useNavigate();
	const { chatId } = useParams();
	const { logout } = useAuth();
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState<Filter>('all');
	const listRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (listRef.current) listRef.current.scrollTop = savedListScrollTop;
	}, [chats.length > 0]);

	// Muted chats do not count toward unread badges
	const unreadChats = chats.filter((c) => !c.isArchived && !c.isMuted && c.unreadCount).length;
	const archivedCount = chats.filter((c) => c.isArchived).length;
	const q = query.trim().toLowerCase();

	const shown = useMemo(
		() =>
			chats.filter((c) => {
				if (q && !(c.partner?.name || '').toLowerCase().includes(q)) return false;
				if (filter === 'archived') return !!c.isArchived;
				if (c.isArchived) return false;
				if (filter === 'unread') return !c.isMuted && !!c.unreadCount;
				return true;
			}),
		[chats, q, filter]
	);

	const filters: { id: Filter; label: string; count?: number }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'unread', label: 'Unread', count: unreadChats },
		{ id: 'archived', label: 'Archived', count: archivedCount },
	];

	return (
		<aside className={`${chatId ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]`}>
			<div className='flex items-center gap-2 px-4 pb-2 pt-4'>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Chats</h1>
				<button type='button' aria-label='New chat' title='New chat' onClick={onNewChat} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<MessageSquarePlus size={22} />
				</button>
				<button type='button' aria-label='Log out' title='Log out' onClick={logout} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<LogOut size={20} />
				</button>
			</div>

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
							const mine = !!last && last.senderId !== chat.partner?._id;
							return (
								<Row
									key={chat._id}
									active={chatId === chat._id}
									avatar={<Avatar src={chat.partner?.avatarUrl} alt={chat.partner?.name || 'User'} />}
									title={
										<>
											<span className='truncate'>{chat.partner?.name || 'Deleted user'}</span>
											{chat.isPinned && <Pin size={14} className='shrink-0 text-[#641368]' aria-label='Pinned' />}
											{chat.isMuted && <BellOff size={14} className='shrink-0 text-gray-400' aria-label='Muted' />}
										</>
									}
									time={<span className={unread && !chat.isMuted ? 'font-semibold text-[#641368]' : ''}>{formatListTime(last?.createdAt || chat.lastActivityAt)}</span>}
									subtitle={
										typing[chat._id] ? (
											<TypingText />
										) : (
											<>
												{mine && last && <CheckCheck size={16} className={`shrink-0 ${last.status === 'read' ? 'text-purple-500' : 'text-gray-400'}`} />}
												<span className={`truncate ${unread && !chat.isMuted ? 'font-medium text-gray-800' : ''}`}>{last ? previewOf(last.content, last.hasAttachments) : 'No messages yet'}</span>
											</>
										)
									}
									badge={<UnreadBadge count={unread} muted={chat.isMuted} />}
									actions={
										onUpdatePreferences && (
											<>
												<button
													type='button'
													aria-label={chat.isPinned ? 'Unpin chat' : 'Pin chat'}
													title={chat.isPinned ? 'Unpin chat' : 'Pin chat'}
													onClick={(e) => {
														e.stopPropagation();
														void onUpdatePreferences(chat._id, { pinned: !chat.isPinned });
													}}
													className={`rounded-full p-1.5 hover:bg-gray-200 ${chat.isPinned ? 'text-[#641368]' : 'text-gray-400'}`}
												>
													<Pin size={15} />
												</button>
												<button
													type='button'
													aria-label={chat.isMuted ? 'Unmute chat' : 'Mute chat'}
													title={chat.isMuted ? 'Unmute chat' : 'Mute chat'}
													onClick={(e) => {
														e.stopPropagation();
														void onUpdatePreferences(chat._id, { muted: !chat.isMuted });
													}}
													className={`rounded-full p-1.5 hover:bg-gray-200 ${chat.isMuted ? 'text-gray-700' : 'text-gray-400'}`}
												>
													{chat.isMuted ? <BellOff size={15} /> : <Bell size={15} />}
												</button>
												<button
													type='button'
													aria-label={chat.isArchived ? 'Unarchive chat' : 'Archive chat'}
													title={chat.isArchived ? 'Unarchive chat' : 'Archive chat'}
													onClick={(e) => {
														e.stopPropagation();
														void onUpdatePreferences(chat._id, { archived: !chat.isArchived });
													}}
													className={`rounded-full p-1.5 hover:bg-gray-200 ${chat.isArchived ? 'text-[#641368]' : 'text-gray-400'}`}
												>
													<Archive size={15} />
												</button>
											</>
										)
									}
									onClick={() => navigate(`/chats/${chat._id}`)}
								/>
							);
					  })}

				{!loading && shown.length === 0 && (
					<div className='px-6 py-16 text-center'>
						<p className='text-sm text-gray-500'>{q || filter !== 'all' ? 'No chats match' : 'No chats here yet'}</p>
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