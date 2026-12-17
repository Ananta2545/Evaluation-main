import { Check, Forward, Loader2, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, Message } from '~/types';
import { previewOf } from '~/utils/messages';

const MAX_FORWARD_TARGETS = 10;

interface ForwardMessageDialogProps {
	message: Message;
	chats: ChatSummary[];
	onClose: () => void;
}

/** Pick one or more existing chats and forward a message to all of them at once */
export const ForwardMessageDialog = ({ message, chats, onClose }: ForwardMessageDialogProps) => {
	const [search, setSearch] = useState('');
	const [selected, setSelected] = useState<string[]>([]);
	const [sending, setSending] = useState(false);

	const q = search.trim().toLowerCase();
	const filtered = useMemo(
		() => chats.filter((c) => !q || (c.partner?.name || '').toLowerCase().includes(q)),
		[chats, q]
	);

	const toggleChat = (id: string) => {
		setSelected((prev) => {
			if (prev.includes(id)) return prev.filter((item) => item !== id);
			if (prev.length >= MAX_FORWARD_TARGETS) {
				toast.info(`You can forward to at most ${MAX_FORWARD_TARGETS} chats at once`);
				return prev;
			}
			return [...prev, id];
		});
	};

	const handleForward = async () => {
		if (!selected.length || sending) return;
		setSending(true);
		try {
			await api.post(`/messages/${message._id}/forward`, { targetChatIds: selected });
			toast.success(selected.length === 1 ? 'Message forwarded' : `Forwarded to ${selected.length} chats`);
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not forward message'));
			setSending(false);
		}
	};

	const preview = previewOf(message.content, !!message.attachments?.length);

	return (
		<Dialog open onOpenChange={(o) => !o && !sending && onClose()}>
			<DialogContent className='flex max-h-[82dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='px-5 pb-2 pt-5'>
					<DialogTitle className='flex items-center gap-2 text-xl font-bold text-[#641368]'>
						<Forward size={20} />
						Forward message
					</DialogTitle>
					{preview && (
						<p className='mt-2 truncate rounded-lg bg-purple-50 px-3 py-1.5 text-xs text-gray-700'>
							{preview}
						</p>
					)}
				</div>

				<div className='px-4 pb-2'>
					<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
						<Search size={18} />
						<input
							autoFocus
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder='Search chats'
							aria-label='Search chats to forward to'
							className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500'
						/>
					</label>
				</div>

				<ul className='min-h-[140px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
					{filtered.length === 0 ? (
						<li className='px-6 py-8 text-center text-sm text-gray-500'>
							{chats.length === 0 ? 'No chats available yet' : 'No matching chats'}
						</li>
					) : (
						filtered.map((chat) => {
							const isSelected = selected.includes(chat._id);
							return (
								<li key={chat._id}>
									<button
										type='button'
										disabled={sending}
										onClick={() => toggleChat(chat._id)}
										className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-gray-50 disabled:opacity-60 ${
											isSelected ? 'bg-purple-50/70' : ''
										}`}
									>
										<span
											className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
												isSelected ? 'border-[#641368] bg-[#641368] text-white' : 'border-gray-300 bg-white'
											}`}
										>
											{isSelected && <Check size={14} />}
										</span>
										<img
											src={chat.partner?.avatarUrl ? fileUrl(chat.partner.avatarUrl) : '/assets/person.jpg'}
											alt={chat.partner?.name || 'User'}
											className='h-10 w-10 shrink-0 rounded-full object-cover'
											onError={(e) => {
												e.currentTarget.src = '/assets/person.jpg';
											}}
										/>
										<span className='min-w-0 flex-1'>
											<span className='block truncate text-[15px] font-medium capitalize text-gray-900'>
												{chat.partner?.name || 'Deleted user'}
											</span>
											{chat.partner?.about && (
												<span className='block truncate text-xs text-gray-500'>{chat.partner.about}</span>
											)}
										</span>
									</button>
								</li>
							);
						})
					)}
				</ul>

				<div className='flex items-center justify-between border-t border-gray-100 px-4 py-3'>
					<span className='text-xs text-gray-500'>
						{selected.length ? `${selected.length} selected` : 'Select one or more chats'}
					</span>
					<div className='flex items-center gap-2'>
						<Button type='button' variant='ghost' disabled={sending} onClick={onClose}>
							Cancel
						</Button>
						<Button
							type='button'
							disabled={!selected.length || sending}
							onClick={handleForward}
							className='bg-[#641368] text-white hover:bg-[#7a1a7e]'
						>
							{sending && <Loader2 className='mr-1.5 h-4 w-4 animate-spin' />}
							Forward{selected.length > 1 ? ` (${selected.length})` : ''}
						</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
