import { BellOff, CheckCheck, LogOut, MessageSquarePlus, Pin, Search, UserRound, MoreVertical } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '~/context/AuthContext';
import { api, fileUrl } from '~/lib/api';
import type { ChatSummary } from '~/types';
import { formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';
import { ProfileDialog } from '~/components/ProfileDialog';
import { useQueryClient } from '@tanstack/react-query';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';

type Filter = 'all' | 'unread' | 'archived';

interface ChatListProps {
	chats: ChatSummary[];
	loading: boolean;
	typing?: Record<string, boolean>;
	onNewChat: () => void;
}

const TypingText = () => <span className='font-medium text-green-600'>typing?</span>;
const UnreadBadge = ({ count }: { count?: number }) => count ? (<span className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#641368] px-1.5 text-[11px] font-bold text-white'>{count > 99 ? '99+' : count}</span>) : null;
const Avatar = ({ src, alt }: { src?: string; alt: string }) => (<img src={src ? fileUrl(src) : '/assets/person.jpg'} alt={alt} className='h-12 w-12 shrink-0 rounded-full object-cover' onError={(e) => { e.currentTarget.src = '/assets/person.jpg'; }} />);

const Row = ({ avatar, title, time, subtitle, badge, active, onClick, actions, icons }: { avatar: React.ReactNode; title: React.ReactNode; time?: React.ReactNode; subtitle: React.ReactNode; badge?: React.ReactNode; active?: boolean; onClick: () => void; actions?: React.ReactNode; icons?: React.ReactNode; }) => (
	<div className={`group flex w-full items-center gap-1 px-2 transition-colors hover:bg-gray-50 ${active ? 'bg-purple-50 hover:bg-purple-50' : ''}`}>
		<button type='button' onClick={onClick} className='flex min-w-0 flex-1 items-center gap-3 px-1 text-left'>
			{avatar}
			<div className='flex min-w-0 flex-1 flex-col justify-center border-b border-gray-100 py-3'>
				<div className='flex items-center justify-between gap-2'>
					<span className='flex min-w-0 items-center gap-1 truncate text-[16px] font-medium capitalize text-gray-900'>{icons}{title}</span>
					{time && <span className='shrink-0 text-xs text-gray-500'>{time}</span>}
				</div>
				<div className='mt-0.5 flex items-center justify-between gap-2'>
					<span className='flex min-w-0 items-center gap-1 truncate text-sm text-gray-500'>{subtitle}</span>
					{badge}
				</div>
			</div>
		</button>
		{actions}
	</div>
);

let savedListScrollTop = 0;

const ChatList = ({ chats, loading, typing = {}, onNewChat }: ChatListProps) => {
	const navigate = useNavigate();
	const { chatId } = useParams();
	const { logout } = useAuth();
	const qc = useQueryClient();
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState<Filter>('all');
	const [showProfile, setShowProfile] = useState(false);
	const [showStarred, setShowStarred] = useState(false);
	const [starred, setStarred] = useState<any[]>([]);
	const listRef = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => { if (listRef.current) listRef.current.scrollTop = savedListScrollTop; }, [chats.length > 0]);

	const unreadChats = chats.filter((c) => c.unreadCount && !c.archived).length;
	const archivedCount = chats.filter((c) => c.archived).length;
	const q = query.trim().toLowerCase();
	const shown = useMemo(() => chats.filter((c) => {
		const name = c.isGroup ? (c.name || 'Group') : (c.partner?.name || '');
		if (q && !name.toLowerCase().includes(q)) return false;
		if (filter === 'archived') return !!c.archived;
		if (c.archived) return false;
		if (filter === 'unread') return !!c.unreadCount;
		return true;
	}), [chats, q, filter]);
	const filters: { id: Filter; label: string; count?: number }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'unread', label: 'Unread', count: unreadChats },
		{ id: 'archived', label: 'Archived', count: archivedCount },
	];

	const updateSetting = async (id: string, patch: any) => {
		await api.patch(`/chats/${id}/settings`, patch);
		qc.invalidateQueries({ queryKey: INBOX_KEY });
	};

	const loadStarred = async () => {
		const { data } = await api.get('/messages/starred/list');
		setStarred(data.messages || []);
		setShowStarred(true);
	};

	return (
		<aside className={`${chatId ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]`}>
			<div className='flex items-center gap-2 px-4 pb-2 pt-4'>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Chats</h1>
				<button type='button' aria-label='Starred' title='Starred messages' onClick={loadStarred} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>?</button>
				<button type='button' aria-label='Profile' title='Profile' onClick={() => setShowProfile(true)} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<UserRound size={20} />
				</button>
				<button type='button' aria-label='New chat' title='New chat / group' onClick={onNewChat} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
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
					<button key={f.id} type='button' onClick={() => setFilter(f.id)} className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors ${filter === f.id ? 'bg-purple-100 text-[#641368]' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
						{f.label}
						{!!f.count && <span className='rounded-full bg-[#641368] px-1.5 text-[11px] font-semibold leading-4 text-white'>{f.count}</span>}
					</button>
				))}
			</div>

			<div ref={listRef} onScroll={(e) => { savedListScrollTop = e.currentTarget.scrollTop; }} className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]'>
				{loading
					? Array.from({ length: 6 }).map((_, i) => (
							<div key={i} className='flex items-center gap-3 px-3 py-3'>
								<div className='h-12 w-12 animate-pulse rounded-full bg-gray-200' />
								<div className='flex-1 space-y-2'><div className='h-3 w-1/2 animate-pulse rounded bg-gray-200' /><div className='h-3 w-3/4 animate-pulse rounded bg-gray-100' /></div>
							</div>
					  ))
					: shown.map((chat) => {
							const last = chat.lastMessage;
							const unread = chat.unreadCount || 0;
							const mine = !!last && last.senderId !== chat.partner?._id;
							const name = chat.isGroup ? (chat.name || 'Group') : (chat.partner?.name || 'Deleted user');
							const avatar = chat.isGroup ? undefined : chat.partner?.avatarUrl;
							return (
								<Row
									key={chat._id}
									active={chatId === chat._id}
									avatar={chat.isGroup ? <div className='flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-purple-100 text-purple-700 font-semibold'>#</div> : <Avatar src={avatar} alt={name} />}
									title={name}
									icons={<>{chat.pinnedAt ? <Pin size={12} className='shrink-0 text-gray-400' /> : null}{chat.muted ? <BellOff size={12} className='shrink-0 text-gray-400' /> : null}</>}
									time={<span className={unread ? 'font-semibold text-[#641368]' : ''}>{formatListTime(last?.createdAt || chat.lastActivityAt)}</span>}
									subtitle={typing[chat._id] ? <TypingText /> : (
										<>
											{mine && last && <CheckCheck size={16} className={`shrink-0 ${last.status === 'read' ? 'text-purple-500' : 'text-gray-400'}`} />}
											<span className={`truncate ${unread ? 'font-medium text-gray-800' : ''}`}>{last ? previewOf(last.content, last.hasAttachments, (last as any).deletedForEveryone) : 'No messages yet'}</span>
										</>
									)}
									badge={<UnreadBadge count={unread} />}
									onClick={() => navigate(`/chats/${chat._id}`)}
									actions={
										<DropdownMenu>
											<DropdownMenuTrigger asChild>
												<button type='button' aria-label='Chat actions' className='rounded-full p-1.5 text-gray-400 opacity-0 hover:bg-gray-100 group-hover:opacity-100'><MoreVertical size={16} /></button>
											</DropdownMenuTrigger>
											<DropdownMenuContent align='end'>
												<DropdownMenuItem onSelect={() => updateSetting(chat._id, { pinned: !chat.pinnedAt })}>{chat.pinnedAt ? 'Unpin' : 'Pin'}</DropdownMenuItem>
												<DropdownMenuItem onSelect={() => updateSetting(chat._id, { muted: !chat.muted })}>{chat.muted ? 'Unmute' : 'Mute'}</DropdownMenuItem>
												<DropdownMenuItem onSelect={() => updateSetting(chat._id, { archived: !chat.archived })}>{chat.archived ? 'Unarchive' : 'Archive'}</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									}
								/>
							);
					  })}

				{!loading && shown.length === 0 && (
					<div className='px-6 py-16 text-center'>
						<p className='text-sm text-gray-500'>{q || filter !== 'all' ? 'No chats match' : 'No chats here yet'}</p>
						{!q && filter === 'all' && <button type='button' onClick={onNewChat} className='mt-4 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7a1a7e]'>Start a chat</button>}
					</div>
				)}
			</div>
			{showProfile && <ProfileDialog onClose={() => setShowProfile(false)} />}
			{showStarred && (
				<div className='fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4' onClick={() => setShowStarred(false)}>
					<div className='max-h-[80vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-4 shadow-xl' onClick={(e) => e.stopPropagation()}>
						<div className='mb-3 flex items-center justify-between'><h2 className='text-lg font-semibold'>Starred messages</h2><button className='rounded px-2 py-1 hover:bg-gray-100' onClick={() => setShowStarred(false)}>Close</button></div>
						{starred.length === 0 ? <p className='text-sm text-gray-500'>No starred messages.</p> : starred.map((m: any) => (
							<button key={m._id} className='mb-2 w-full rounded-lg border p-3 text-left hover:bg-gray-50' onClick={() => { navigate(`/chats/${m.chat}`); setShowStarred(false); }}>
								<div className='text-xs text-gray-500'>{new Date(m.createdAt).toLocaleString()}</div>
								<div className='mt-1 text-sm text-gray-800'>{m.content || (m.attachments?.length ? '?? Attachment' : '')}</div>
							</button>
						))}
					</div>
				</div>
			)}
		</aside>
	);
};

export default ChatList;
