import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Forward, Loader2, Star, StarOff } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { MessageStarredEvent, StarredItem } from '~/types';
import { formatClock, formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';

const STARRED_KEY = ['starred'];

type Cursor = { before: string; beforeId: string };
// `next` is taken when the page arrives, so unstarring every row of a page does not lose the way to the older ones
type StarredPage = { items: StarredItem[]; hasMore: boolean; next?: Cursor };

/** My starred messages, newest star first. Tapping one opens its chat next to this list, at that message. */
export const StarredList = () => {
	const navigate = useNavigate();
	const { chatId } = useParams();
	const { user } = useAuth();
	const queryClient = useQueryClient();
	const [selected, setSelected] = useState<string | null>(null);

	const query = useInfiniteQuery({
		queryKey: STARRED_KEY,
		queryFn: async ({ pageParam }) => {
			const data = (await api.get('/messages/starred', { params: pageParam ?? {} })).data as StarredPage;
			const last = data.items[data.items.length - 1];
			return { ...data, next: data.hasMore && last ? { before: last.starredAt, beforeId: last.starId } : undefined };
		},
		initialPageParam: null as Cursor | null,
		getNextPageParam: (last) => last.next,
		// stars change in the chats while this list is closed, so it is fetched again every time it opens
		staleTime: 0,
	});
	const items = query.data?.pages.flatMap((p) => p.items) ?? [];

	const removeItem = (messageId: string) =>
		queryClient.setQueryData<InfiniteData<StarredPage>>(STARRED_KEY, (data) => data && { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((i) => i.message._id !== messageId) })) });

	// a star or unstar from a chat, or from my other tabs
	useSocketEvent<MessageStarredEvent>('message_starred', (e) => (e.starred ? queryClient.invalidateQueries({ queryKey: STARRED_KEY }) : removeItem(e.messageId)));

	const unstar = (messageId: string) => {
		removeItem(messageId);
		api.delete(`/messages/${messageId}/star`).catch((err) => {
			toast.error(errorMessage(err, 'Could not update the star'));
			queryClient.invalidateQueries({ queryKey: STARRED_KEY });
		});
	};

	const open = (item: StarredItem) => {
		setSelected(item.message._id);
		navigate(`/starred/${item.chat._id}?m=${item.message._id}`);
	};

	return (
		<aside className={`${chatId ? 'hidden md:flex' : 'flex'} min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]`}>
			<div className='flex items-center gap-2 px-2 pb-2 pt-4'>
				<button type='button' aria-label='Back to chats' title='Back to chats' onClick={() => navigate('/chats')} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<ArrowLeft size={22} />
				</button>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Starred messages</h1>
			</div>

			<ul className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]'>
				{items.map((item) => {
					const { message } = item;
					const partnerName = item.chat.partner?.name || 'Deleted user';
					const mine = message.sender === user?._id;
					const image = message.attachments?.find((a) => a.kind === 'image');
					return (
						<li key={item.starId} className='relative border-b border-gray-100'>
							<button type='button' onClick={() => open(item)} className={`w-full px-4 py-3 text-left hover:bg-gray-50 ${selected === message._id ? 'bg-purple-50 hover:bg-purple-50' : ''}`}>
								<span className='flex items-center gap-2 pr-8 text-sm'>
									<img
										src={item.chat.partner?.avatarUrl ? fileUrl(item.chat.partner.avatarUrl) : '/assets/person.jpg'}
										alt={partnerName}
										className='h-6 w-6 shrink-0 rounded-full object-cover'
										onError={(e) => {
											e.currentTarget.src = '/assets/person.jpg';
										}}
									/>
									<span className='flex min-w-0 items-center gap-1 font-medium capitalize text-gray-900'>
										<span className='truncate'>{mine ? 'You' : partnerName}</span>
										<ChevronRight size={14} className='shrink-0 text-gray-400' />
										<span className='truncate'>{mine ? partnerName : 'You'}</span>
									</span>
									<span className='ml-auto shrink-0 text-xs text-gray-500'>{formatListTime(message.createdAt)}</span>
								</span>
								<span className={`ml-8 mt-2 block w-fit max-w-[85%] rounded-xl border px-3 py-2 text-sm shadow-sm ${mine ? 'border-[#FFE1FE] bg-[#FFE1FE]' : 'border-gray-200 bg-white'}`}>
									{message.forwarded && (
										<span className='mb-1 flex items-center gap-1 text-xs italic text-gray-500'>
											<Forward size={12} /> Forwarded
										</span>
									)}
									{image && <img src={fileUrl(image.url)} alt={image.name || 'photo'} className='mb-1 max-h-40 rounded-lg object-cover' />}
									<span className='line-clamp-6 whitespace-pre-wrap break-words text-gray-900'>{message.content || (image ? '' : previewOf('', !!message.attachments?.length))}</span>
									<span className='mt-1 flex items-center justify-end gap-1 text-[11px] text-gray-500'>
										<Star size={11} className='fill-current' /> {formatClock(message.createdAt)}
									</span>
								</span>
							</button>
							<button type='button' aria-label='Unstar' title='Unstar' onClick={() => unstar(message._id)} className='absolute right-2 top-2 rounded-full p-1.5 text-gray-500 hover:bg-purple-50 hover:text-[#641368]'>
								<StarOff size={16} />
							</button>
						</li>
					);
				})}

				{query.isLoading || query.isFetchingNextPage ? (
					<li className='flex justify-center py-6'>
						<Loader2 className='animate-spin text-purple-500' />
					</li>
				) : query.isError ? (
					<li className='px-6 py-16 text-center text-sm text-red-600'>{errorMessage(query.error, 'Could not load starred messages')}</li>
				) : query.hasNextPage ? (
					<li className='flex justify-center py-4'>
						<button type='button' onClick={() => query.fetchNextPage()} className='rounded-full bg-purple-100 px-4 py-1.5 text-sm font-medium text-[#641368] hover:bg-purple-200'>
							Load more
						</button>
					</li>
				) : (
					items.length === 0 && <li className='px-6 py-16 text-center text-sm text-gray-500'>No starred messages yet</li>
				)}
			</ul>
		</aside>
	);
};
