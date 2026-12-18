import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Forward, Loader2, Paperclip, Star } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import LinkifiedText from '~/components/LinkifiedText';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { useAuth } from '~/context/AuthContext';
import { useSocketEvent } from '~/context/SocketContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { Message, StarredMessage } from '~/types';
import { formatListTime } from '~/utils/format';

interface StarredMessagesDialogProps {
	onClose: () => void;
	onForward: (message: Message) => void;
}

/** Shows the current user's starred messages across chats, with jump-to-chat, unstar, and forward actions */
export const StarredMessagesDialog = ({ onClose, onForward }: StarredMessagesDialogProps) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const queryClient = useQueryClient();
	const [busyId, setBusyId] = useState<string | null>(null);

	const { data, isLoading, isError, refetch } = useQuery({
		queryKey: ['starred-messages'],
		queryFn: async () => (await api.get('/messages/starred')).data.messages as StarredMessage[],
		refetchOnWindowFocus: false,
	});

	useSocketEvent<{ messageId: string; starred: boolean }>('message_starred', () => {
		queryClient.invalidateQueries({ queryKey: ['starred-messages'] });
	});

	const handleUnstar = async (msg: StarredMessage) => {
		setBusyId(msg._id);
		try {
			await api.put(`/messages/${msg._id}/star`, { starred: false });
			queryClient.setQueryData<StarredMessage[]>(['starred-messages'], (prev = []) => prev.filter((m) => m._id !== msg._id));
		} catch (err) {
			toast.error(errorMessage(err, 'Could not remove star'));
		} finally {
			setBusyId(null);
		}
	};

	const openInChat = (msg: StarredMessage) => {
		navigate(`/chats/${msg.chat}`, { state: { highlightMessageId: msg._id } });
		onClose();
	};

	const messages = data ?? [];

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[82dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-lg'>
				<div className='border-b border-gray-100 px-5 py-4'>
					<DialogTitle className='flex items-center gap-2 text-xl font-bold text-[#641368]'>
						<Star size={20} className='fill-amber-400 text-amber-500' />
						Starred messages
					</DialogTitle>
				</div>

				<div className='min-h-[180px] flex-1 overflow-y-auto bg-[#F7F3FA]/60 p-3 [scrollbar-width:thin]'>
					{isLoading ? (
						<div className='flex justify-center py-12'>
							<Loader2 className='animate-spin text-purple-500' />
						</div>
					) : isError ? (
						<div className='py-10 text-center'>
							<p className='text-sm text-red-600'>Could not load starred messages</p>
							<Button type='button' variant='outline' size='sm' className='mt-3' onClick={() => refetch()}>
								Try again
							</Button>
						</div>
					) : messages.length === 0 ? (
						<div className='px-6 py-12 text-center'>
							<Star size={28} className='mx-auto mb-2 text-purple-300' />
							<p className='text-sm font-medium text-gray-700'>No starred messages yet</p>
							<p className='mt-1 text-xs text-gray-500'>Use the menu on any message to star it for quick access here.</p>
						</div>
					) : (
						<ul className='space-y-2.5'>
							{messages.map((msg) => {
								const mine = msg.sender === user?._id;
								const partnerName = msg.chatPartner?.name || 'Chat';
								return (
									<li key={msg._id} className='rounded-xl border border-purple-100 bg-white p-3 shadow-sm'>
										<div className='mb-1.5 flex items-center justify-between gap-2'>
											<div className='flex min-w-0 items-center gap-2'>
												<img
													src={msg.chatPartner?.avatarUrl ? fileUrl(msg.chatPartner.avatarUrl) : '/assets/person.jpg'}
													alt={partnerName}
													className='h-6 w-6 shrink-0 rounded-full object-cover'
													onError={(e) => {
														e.currentTarget.src = '/assets/person.jpg';
													}}
												/>
												<span className='truncate text-xs font-semibold text-gray-800'>
													{mine ? 'You' : msg.senderName}
													<span className='font-normal text-gray-400'> in </span>
													<span className='capitalize'>{partnerName}</span>
												</span>
											</div>
											<span className='shrink-0 text-[11px] text-gray-400'>{formatListTime(msg.createdAt)}</span>
										</div>

										{msg.forwarded && (
											<p className='mb-1 flex items-center gap-1 text-[11px] italic text-gray-500'>
												<Forward size={12} />
												Forwarded
											</p>
										)}

										{!!msg.attachments?.length && (
											<p className='mb-1 flex items-center gap-1 text-xs text-purple-700'>
												<Paperclip size={13} />
												{msg.attachments.length === 1
													? msg.attachments[0].name || 'Attachment'
													: `${msg.attachments.length} attachments`}
											</p>
										)}

										{msg.content && (
											<LinkifiedText className='line-clamp-4 whitespace-pre-wrap text-sm text-gray-800 [overflow-wrap:anywhere]' text={msg.content.trim()} />
										)}

										<div className='mt-2.5 flex items-center justify-end gap-1 border-t border-gray-100 pt-2'>
											<button
												type='button'
												onClick={() => openInChat(msg)}
												className='inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#641368] hover:bg-purple-50'
											>
												<ArrowUpRight size={14} />
												Open chat
											</button>
											<button
												type='button'
												onClick={() => {
													onClose();
													onForward(msg);
												}}
												className='inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100'
											>
												<Forward size={14} />
												Forward
											</button>
											<button
												type='button'
												disabled={busyId === msg._id}
												onClick={() => handleUnstar(msg)}
												className='inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-amber-600 hover:bg-amber-50 disabled:opacity-50'
											>
												<Star size={14} className='fill-amber-400 text-amber-500' />
												Unstar
											</button>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</DialogContent>
		</Dialog>
	);
};
