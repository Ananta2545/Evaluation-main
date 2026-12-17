import { useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { INBOX_KEY, fetchChats } from '~/hooks/useChatInbox';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, ForwardTarget, Message } from '~/types';
import { MAX_FORWARD_TARGETS, makeMessageId } from '~/utils/messages';

/** Pick up to 5 of my chats and send each of them a copy of the message, marked "Forwarded" */
export const ForwardDialog = ({ message, onClose }: { message: Message; onClose: () => void }) => {
	// the chat list that ChatsPage loads and keeps live; this only reads it and never fetches
	const { data: chats } = useQuery<ChatSummary[]>({ queryKey: INBOX_KEY, queryFn: fetchChats, enabled: false });
	const [search, setSearch] = useState('');
	const [selected, setSelected] = useState<string[]>([]);
	const [sending, setSending] = useState(false);
	// one message id per chat for as long as the dialog is open, so sending again after an error cannot make a second copy
	const ids = useRef(new Map<string, string>());

	const q = search.trim().toLowerCase();
	const withPartner = (chats ?? []).filter((c) => c.partner);
	const shown = withPartner.filter((c) => (c.partner?.name || '').toLowerCase().includes(q));
	const full = selected.length >= MAX_FORWARD_TARGETS;

	const toggle = (chatId: string) => setSelected((prev) => (prev.includes(chatId) ? prev.filter((id) => id !== chatId) : [...prev, chatId]));

	const forward = async () => {
		const targets: ForwardTarget[] = selected.map((chatId) => {
			if (!ids.current.has(chatId)) ids.current.set(chatId, makeMessageId());
			return { chatId, id: ids.current.get(chatId) as string };
		});
		setSending(true);
		try {
			await api.post(`/messages/${message._id}/forward`, { targets });
			toast.success(`Forwarded to ${targets.length} chat${targets.length > 1 ? 's' : ''}`);
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not forward'));
			setSending(false);
		}
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[80dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='px-5 pb-2 pt-5'>
					<DialogTitle className='text-xl font-bold text-[#641368]'>Forward to</DialogTitle>
				</div>
				<div className='px-4 pb-2'>
					<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
						<Search size={18} />
						<input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search chats' aria-label='Search chats' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
					</label>
				</div>
				<ul className='min-h-[120px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
					{!chats ? (
						<li className='flex justify-center py-8'>
							<Loader2 className='animate-spin text-purple-500' />
						</li>
					) : shown.length === 0 ? (
						<li className='px-6 py-8 text-center text-sm text-gray-500'>{withPartner.length ? 'No chats match' : 'No chats yet'}</li>
					) : (
						shown.map((c) => {
							const checked = selected.includes(c._id);
							const disabled = sending || (full && !checked);
							return (
								<li key={c._id}>
									<label className={`flex items-center gap-3 px-4 py-2.5 ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-purple-50'}`}>
										<img src={c.partner?.avatarUrl ? fileUrl(c.partner.avatarUrl) : '/assets/person.jpg'} alt={c.partner?.name} className='h-12 w-12 shrink-0 rounded-full object-cover' />
										<span className='min-w-0 flex-1 truncate text-[16px] font-medium capitalize text-gray-900'>{c.partner?.name}</span>
										<input type='checkbox' checked={checked} disabled={disabled} onChange={() => toggle(c._id)} className='h-5 w-5 shrink-0 accent-[#641368]' />
									</label>
								</li>
							);
						})
					)}
				</ul>
				<div className='flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-3'>
					<span className='text-sm text-gray-500'>
						{selected.length}/{MAX_FORWARD_TARGETS} selected
					</span>
					<button type='button' disabled={!selected.length || sending} onClick={forward} className='flex items-center gap-2 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7a1a7e] disabled:opacity-50'>
						{sending && <Loader2 size={16} className='animate-spin' />}
						Send
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
