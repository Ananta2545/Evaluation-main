import { useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Search, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { useUserSearch } from '~/hooks/useUserSearch';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, User } from '~/types';
import { createGroupSchema } from '~/utils/groupValidation';

type FormErrors = { name?: string; participantIds?: string };

/** Create a new group chat with a name and multiple participants */
export const NewGroupDialog = ({ onClose }: { onClose: () => void }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const nameInputRef = useRef<HTMLInputElement>(null);
	const [groupName, setGroupName] = useState('');
	const [selected, setSelected] = useState<User[]>([]);
	const [search, setSearch] = useState('');
	const { users: people, loading } = useUserSearch(search);
	const [errors, setErrors] = useState<FormErrors>({});
	const [creating, setCreating] = useState(false);

	const toggleMember = (person: User) => {
		setSelected((prev) => {
			const next = prev.some((u) => u._id === person._id) ? prev.filter((u) => u._id !== person._id) : [...prev, person];
			if (next.length > 0 && errors.participantIds) setErrors((e) => ({ ...e, participantIds: undefined }));
			return next;
		});
	};

	const createGroup = async (e: React.FormEvent) => {
		e.preventDefault();
		if (creating) return;
		const parsed = createGroupSchema.safeParse({ name: groupName, participantIds: selected.map((u) => u._id) });
		if (!parsed.success) {
			const next: FormErrors = {};
			for (const issue of parsed.error.issues) {
				if (issue.path[0] === 'name' && !next.name) next.name = issue.message;
				if (issue.path[0] === 'participantIds' && !next.participantIds) next.participantIds = issue.message;
			}
			setErrors(next);
			if (next.name) nameInputRef.current?.focus();
			return;
		}
		setErrors({});
		setCreating(true);
		try {
			const { data } = await api.post('/chats/group', parsed.data);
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
				<form onSubmit={createGroup} noValidate className='flex min-h-0 flex-1 flex-col'>
					<div className='px-5 pb-3 pt-5'>
						<DialogTitle className='text-xl font-bold text-[#641368]'>New group</DialogTitle>
					</div>

					<div className='space-y-2 px-4 pb-2'>
						<div>
							<input
								ref={nameInputRef}
								autoFocus
								value={groupName}
								onChange={(e) => {
									setGroupName(e.target.value);
									if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
								}}
								placeholder='Group name'
								aria-label='Group name'
								aria-invalid={!!errors.name}
								className={`h-10 w-full rounded-xl border px-3.5 text-[15px] text-gray-900 outline-none ${
									errors.name ? 'border-red-400 bg-red-50/40 focus:border-red-500' : 'border-purple-100 bg-purple-50/40 focus:border-purple-300 focus:bg-white'
								}`}
							/>
							{errors.name && <p className='mt-1 px-1 text-xs text-red-600'>{errors.name}</p>}
						</div>
						{selected.length > 0 && (
							<div className='flex flex-wrap gap-1.5'>
								{selected.map((u) => (
									<span key={u._id} className='inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-medium text-[#641368]'>
										{u.name}
										<button type='button' aria-label={`Remove ${u.name}`} onClick={() => toggleMember(u)} className='rounded-full hover:bg-purple-200'>
											<X size={12} />
										</button>
									</span>
								))}
							</div>
						)}
					</div>

					<div className='px-4 pb-2'>
						<label className='flex h-10 items-center gap-3 rounded-full bg-gray-100 px-4 text-gray-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-purple-200'>
							<Search size={18} />
							<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search people to add' aria-label='Search people' className='min-w-0 flex-1 bg-transparent text-[15px] text-gray-900 outline-none placeholder:text-gray-500' />
						</label>
					</div>

					<ul className='min-h-[120px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
						{loading ? (
							<li className='flex justify-center py-8'>
								<Loader2 className='animate-spin text-purple-500' />
							</li>
						) : people.length === 0 ? (
							<li className='px-6 py-8 text-center text-sm text-gray-500'>Nobody found</li>
						) : (
							people.map((p) => {
								const picked = selected.some((u) => u._id === p._id);
								return (
									<li key={p._id}>
										<button
											type='button'
											disabled={creating}
											onClick={() => toggleMember(p)}
											className='flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-gray-50 disabled:opacity-60'
										>
											<img src={p.avatarUrl ? fileUrl(p.avatarUrl) : '/assets/person.jpg'} alt={p.name} className='h-12 w-12 shrink-0 rounded-full object-cover' />
											<span className='min-w-0 flex-1'>
												<span className='block truncate text-[16px] font-medium capitalize text-gray-900'>{p.name}</span>
												<span className='block truncate text-sm text-gray-500'>{p.about}</span>
											</span>
											<span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${picked ? 'border-[#641368] bg-[#641368] text-white' : 'border-gray-300'}`}>
												{picked && <Check size={12} />}
											</span>
										</button>
									</li>
								);
							})
						)}
					</ul>

					<div className='border-t border-gray-100 px-4 py-3'>
						{errors.participantIds && <p className='mb-2 text-center text-xs text-red-600'>{errors.participantIds}</p>}
						<button
							type='submit'
							disabled={creating}
							className='flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#641368] text-sm font-semibold text-white hover:bg-[#7a1a7e] disabled:opacity-50'
						>
							{creating && <Loader2 size={16} className='animate-spin' />}
							Create group{selected.length ? ` (${selected.length})` : ''}
						</button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
};
