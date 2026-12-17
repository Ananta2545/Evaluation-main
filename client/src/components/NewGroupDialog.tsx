import { useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { PeoplePicker, toggled } from '~/components/PeoplePicker';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage } from '~/lib/api';
import type { ChatSummary, User } from '~/types';

export const GROUP_MAX_MEMBERS = 50;

/** Name a group, pick its people, create it */
export const NewGroupDialog = ({ onClose }: { onClose: () => void }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [name, setName] = useState('');
	const [selected, setSelected] = useState<Map<string, User>>(new Map());
	const [creating, setCreating] = useState(false);
	const canCreate = !!name.trim() && selected.size > 0 && !creating;

	const create = async () => {
		setCreating(true);
		try {
			const { data } = await api.post('/chats/groups', { name: name.trim(), userIds: [...selected.keys()] });
			const chat = data.chat as ChatSummary;
			queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => (prev.some((c) => c._id === chat._id) ? prev : [{ ...chat, unreadCount: 0 }, ...prev]));
			navigate(`/chats/${chat._id}`);
			onClose();
		} catch (err) {
			toast.error(errorMessage(err));
			setCreating(false);
		}
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[85dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='px-5 pb-2 pt-5'>
					<DialogTitle className='text-xl font-bold text-[#641368]'>New group</DialogTitle>
					<DialogDescription className='sr-only'>Name the group and choose its members</DialogDescription>
				</div>
				<div className='px-4 pb-2'>
					<input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder='Group name' aria-label='Group name' className='h-10 w-full rounded-lg border border-gray-200 px-3 text-[15px] outline-none focus:border-purple-300 focus:ring-2 focus:ring-purple-100' />
				</div>
				{selected.size > 0 && (
					<div className='flex max-h-24 flex-wrap gap-1.5 overflow-y-auto px-4 pb-2'>
						{[...selected.values()].map((p) => (
							<button key={p._id} type='button' onClick={() => setSelected(toggled(selected, p))} aria-label={`Remove ${p.name}`} className='flex items-center gap-1 rounded-full bg-purple-100 py-1 pl-3 pr-2 text-sm text-[#641368]'>
								{p.name}
								<X size={14} />
							</button>
						))}
					</div>
				)}
				<PeoplePicker selected={selected} onToggle={(p) => setSelected((cur) => (cur.size >= GROUP_MAX_MEMBERS - 1 && !cur.has(p._id) ? (toast.info(`A group has up to ${GROUP_MAX_MEMBERS} members`), cur) : toggled(cur, p)))} />
				<div className='flex items-center justify-between gap-3 border-t border-gray-100 px-4 py-3'>
					<span className='text-sm text-gray-500'>{selected.size} selected</span>
					<button type='button' disabled={!canCreate} onClick={create} className='flex items-center gap-2 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white hover:bg-[#7a1a7e] disabled:opacity-50'>
						{creating && <Loader2 size={16} className='animate-spin' />}
						Create group
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
