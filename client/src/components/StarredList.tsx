import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { ArrowLeft, Loader2, StarOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { MessageStarredEvent, StarredItem } from '~/types';
import { formatListTime } from '~/utils/format';
import { previewOf } from '~/utils/messages';

const STARRED_KEY = ['starred'];

type StarredPage = { items: StarredItem[]; hasMore: boolean };
type Cursor = { before: string; beforeId: string } | null;

/** My starred messages, newest star first. Tapping one opens its chat at that message. */
export const StarredList = () => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const queryClient = useQueryClient();

	const query = useInfiniteQuery({
		queryKey: STARRED_KEY,
		queryFn: async ({ pageParam }) => (await api.get('/messages/starred', { params: pageParam ?? {} })).data as StarredPage,
		initialPageParam: null as Cursor,
		getNextPageParam: (last): Cursor | undefined => {
			const item = last.items[last.items.length - 1];
			return last.hasMore && item ? { before: item.starredAt, beforeId: item.starId } : undefined;
		},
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

	return (
		<aside className='flex min-h-0 w-full shrink-0 flex-col border-r border-gray-200 bg-white md:w-[340px] lg:w-[380px]'>
			<div className='flex items-center gap-2 px-2 pb-2 pt-4'>
				<button type='button' aria-label='Back to chats' title='Back to chats' onClick={() => navigate('/chats')} className='rounded-full p-2 text-gray-600 hover:bg-gray-100'>
					<ArrowLeft size={22} />
				</button>
				<h1 className='flex-1 text-[22px] font-bold text-[#641368]'>Starred messages</h1>
			</div>

			<ul className='min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:thin]'>
				{items.map((item) => {
					const partnerName = item.chat.partner?.name || 'Deleted user';
					const mine = item.message.sender === user?._id;
					return (
						<li key={item.starId} className='flex items-center pr-2 hover:bg-gray-50'>
							<button type='button' onClick={() => navigate(`/chats/${item.chat._id}?m=${item.message._id}`)} className='flex min-w-0 flex-1 items-center gap-3 px-3 text-left'>
								<img
									src={item.chat.partner?.avatarUrl ? fileUrl(item.chat.partner.avatarUrl) : '/assets/person.jpg'}
									alt={partnerName}
									className='h-12 w-12 shrink-0 rounded-full object-cover'
									onError={(e) => {
										e.currentTarget.src = '/assets/person.jpg';
									}}
								/>
								<span className='flex min-w-0 flex-1 flex-col justify-center border-b border-gray-100 py-3'>
									<span className='flex items-center justify-between gap-2'>
										<span className='truncate text-[16px] font-medium capitalize text-gray-900'>{mine ? `You · ${partnerName}` : partnerName}</span>
										<span className='shrink-0 text-xs text-gray-500'>{formatListTime(item.starredAt)}</span>
									</span>
									<span className='mt-0.5 truncate text-sm text-gray-500'>{previewOf(item.message.content, !!item.message.attachments?.length)}</span>
								</span>
							</button>
							<button type='button' aria-label='Unstar' title='Unstar' onClick={() => unstar(item.message._id)} className='shrink-0 rounded-full p-2 text-gray-500 hover:bg-purple-50 hover:text-[#641368]'>
								<StarOff size={18} />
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
				) : items.length === 0 ? (
					<li className='px-6 py-16 text-center text-sm text-gray-500'>No starred messages yet</li>
				) : (
					query.hasNextPage && (
						<li className='flex justify-center py-4'>
							<button type='button' onClick={() => query.fetchNextPage()} className='rounded-full bg-purple-100 px-4 py-1.5 text-sm font-medium text-[#641368] hover:bg-purple-200'>
								Load more
							</button>
						</li>
					)
				)}
			</ul>
		</aside>
	);
};
