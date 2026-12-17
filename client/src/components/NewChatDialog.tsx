import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, User } from '~/types';
import { Button } from '~/components/ui/button';

/** Find a person by name (or exact email) and open a chat with them; or create a group */
export const NewChatDialog = ({ onClose }: { onClose: () => void }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const [search, setSearch] = useState('');
	const [people, setPeople] = useState<User[]>([]);
	const [loading, setLoading] = useState(true);
	const [opening, setOpening] = useState<string | null>(null);
	const [mode, setMode] = useState<'direct' | 'group'>('direct');
	const [selected, setSelected] = useState<Record<string, User>>({});
	const [groupName, setGroupName] = useState('');
	const [creating, setCreating] = useState(false);

	useEffect(() => {
		setLoading(true);
		const t = setTimeout(() => {
			api.get('/users', { params: { search } })
				.then(({ data }) => setPeople(data.users))
				.catch((err) => toast.error(errorMessage(err)))
				.finally(() => setLoading(false));
		}, 250);
		return () => clearTimeout(t);
	}, [search]);

	const open = async (person: User) => {
		if (mode === 'group') {
			setSelected((prev) => { const n = { ...prev }; if (n[person._id]) delete n[person._id]; else n[person._id] = person; return n; });
			return;
		}
		setOpening(person._id);
		try {
			const { data } = await api.post('/chats', { userId: person._id });
			const chat = data.chat as ChatSummary;
			queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => (prev.some((c) => c._id === chat._id) ? prev : [{ ...chat, unreadCount: 0 }, ...prev]));
			navigate(`/chats/${chat._id}`);
			onClose();
		} catch (err) { toast.error(errorMessage(err)); setOpening(null); }
	};

	const createGroup = async () => {
		const memberIds = Object.keys(selected);
		if (!groupName.trim()) return toast.error('Group name is required');
		if (memberIds.length < 2) return toast.error('Pick at least 2 other members');
		setCreating(true);
		try {
			const { data } = await api.post('/chats/group', { name: groupName.trim(), memberIds });
			const chat = data.chat as ChatSummary;
			queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => [chat, ...prev.filter((c) => c._id !== chat._id)]);
			navigate(`/chats/${chat._id}`);
			onClose();
		} catch (err) { toast.error(errorMessage(err, 'Could not create group')); }
		finally { setCreating(false); }
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[80dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='px-5 pb-2 pt-5'>
					<DialogTitle className='text-xl font-bold text-[#641368]'>{mode === 'group' ? 'New group' : 'New chat'}</DialogTitle>
					<div className='mt-2 flex gap-2'>
						<button type='button' className={`rounded-full px-3 py-1 text-sm ${mode==='direct'?'bg-purple-100 text-purple-800':'bg-gray-100'}`} onClick={() => setMode('direct')}>Direct</button>
						<button type='button' className={`rounded-full px-3 py-1 text-sm ${mode==='group'?'bg-purple-100 text-purple-800':'bg-gray-100'}`} onClick={() => setMode('group')}><span className='inline-flex items-center gap-1'><Users size={14}/>Group</span></button>
					</div>
				</div>
				{mode === 'group' && (
					<div className='space-y-2 px-4 pb-2'>
						<input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder='Group name' className='w-full rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-purple-200' />
						<div className='text-xs text-gray-500'>Selected: {Object.values(selected).map((u) => u.name).join(', ') || 'none'}</div>
					</div>
				)}
				<div className='px-4 pb-2'>
					<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
						<Search size={18} />
						<input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search by name or exact email' aria-label='Search people' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
					</label>
				</div>
				<ul className='min-h-[120px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
					{loading ? (
						<li className='flex justify-center py-8'><Loader2 className='animate-spin text-purple-500' /></li>
					) : people.length === 0 ? (
						<li className='px-6 py-8 text-center text-sm text-gray-500'>Nobody found</li>
					) : (
						people.map((p) => (
							<li key={p._id}>
								<button type='button' disabled={!!opening} onClick={() => open(p)} className='flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 disabled:opacity-60'>
									<img src={p.avatarUrl ? fileUrl(p.avatarUrl) : '/assets/person.jpg'} alt={p.name} className='h-12 w-12 shrink-0 rounded-full object-cover' />
									<span className='min-w-0 flex-1'>
										<span className='block truncate text-[16px] font-medium capitalize text-gray-900'>{p.name}</span>
										<span className='block truncate text-sm text-gray-500'>{p.about}</span>
									</span>
									{mode === 'group' ? <input type='checkbox' readOnly checked={!!selected[p._id]} /> : opening === p._id && <Loader2 size={18} className='animate-spin text-purple-500' />}
								</button>
							</li>
						))
					)}
				</ul>
				{mode === 'group' && (
					<div className='border-t p-3 flex justify-end'><Button onClick={createGroup} disabled={creating}>{creating ? 'Creating...' : 'Create group'}</Button></div>
				)}
			</DialogContent>
		</Dialog>
	);
};
