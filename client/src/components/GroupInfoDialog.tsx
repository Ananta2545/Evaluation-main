import { useQueryClient } from '@tanstack/react-query';
import { Loader2, LogOut, Pencil, ShieldCheck, ShieldOff, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { GROUP_MAX_MEMBERS } from '~/components/NewGroupDialog';
import { PeoplePicker, toggled } from '~/components/PeoplePicker';
import { useAuth } from '~/context/AuthContext';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary, User } from '~/types';
import { isAdminOf, sortedMembers } from '~/utils/chats';

const iconButton = 'rounded-full p-2 text-gray-500 hover:bg-gray-100 hover:text-[#641368] disabled:opacity-50';

/** A group's name, members and admins. Admins can rename it, add and remove people and choose admins; everyone can leave. */
export const GroupInfoDialog = ({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) => {
	const { user } = useAuth();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const me = user?._id;
	const amAdmin = isAdminOf(chat, me);
	const members = sortedMembers(chat, me);
	const [busy, setBusy] = useState<string | null>(null);
	const [name, setName] = useState<string | null>(null); // not null while renaming
	const [adding, setAdding] = useState<Map<string, User> | null>(null); // not null while choosing people to add
	const [confirmLeave, setConfirmLeave] = useState(false);

	// The server answers with the new chat and also sends chatUpdated, which updates the list: here we only handle errors
	const run = async (key: string, task: () => Promise<unknown>) => {
		setBusy(key);
		try {
			await task();
			return true;
		} catch (err) {
			toast.error(errorMessage(err));
			return false;
		} finally {
			setBusy(null);
		}
	};

	const rename = async () => {
		if (name === null || !name.trim() || name.trim() === chat.name) return setName(null);
		if (await run('rename', () => api.patch(`/chats/${chat._id}`, { name: name.trim() }))) setName(null);
	};
	const addPeople = async () => {
		if (!adding?.size) return;
		if (await run('add', () => api.post(`/chats/${chat._id}/members`, { userIds: [...adding.keys()] }))) setAdding(null);
	};
	const leave = async () => {
		if (!(await run('leave', () => api.delete(`/chats/${chat._id}/members/${me}`)))) return;
		queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => prev.filter((c) => c._id !== chat._id));
		onClose();
		navigate('/chats');
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[85dvh] flex-col gap-0 overflow-hidden rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='px-5 pb-3 pt-5'>
					{name === null ? (
						<div className='flex items-center gap-2'>
							<DialogTitle className='min-w-0 flex-1 truncate text-xl font-bold text-[#641368]'>{chat.name}</DialogTitle>
							{amAdmin && (
								<button type='button' aria-label='Rename group' title='Rename group' onClick={() => setName(chat.name || '')} className={iconButton}>
									<Pencil size={18} />
								</button>
							)}
						</div>
					) : (
						<form
							className='flex gap-2'
							onSubmit={(e) => {
								e.preventDefault();
								rename();
							}}
						>
							<input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label='Group name' className='h-10 min-w-0 flex-1 rounded-lg border border-gray-200 px-3 outline-none focus:border-purple-300 focus:ring-2 focus:ring-purple-100' />
							<button type='submit' disabled={busy === 'rename'} className='rounded-full bg-[#641368] px-4 text-sm font-semibold text-white disabled:opacity-50'>
								Save
							</button>
						</form>
					)}
					<DialogDescription className='mt-1 text-sm text-gray-500'>{members.length} members</DialogDescription>
				</div>

				{adding ? (
					<>
						<PeoplePicker selected={adding} exclude={members.map((m) => m._id)} onToggle={(p) => setAdding((cur) => (cur && cur.size + members.length >= GROUP_MAX_MEMBERS && !cur.has(p._id) ? (toast.info(`A group has up to ${GROUP_MAX_MEMBERS} members`), cur) : cur && toggled(cur, p)))} />
						<div className='flex justify-end gap-2 border-t border-gray-100 px-4 py-3'>
							<button type='button' onClick={() => setAdding(null)} className='rounded-full px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100'>
								Cancel
							</button>
							<button type='button' disabled={!adding.size || busy === 'add'} onClick={addPeople} className='flex items-center gap-2 rounded-full bg-[#641368] px-5 py-2 text-sm font-semibold text-white disabled:opacity-50'>
								{busy === 'add' && <Loader2 size={16} className='animate-spin' />}
								Add {adding.size || ''}
							</button>
						</div>
					</>
				) : (
					<>
						{amAdmin && members.length < GROUP_MAX_MEMBERS && (
							<button type='button' onClick={() => setAdding(new Map())} className='mx-4 mb-2 flex items-center gap-3 rounded-lg px-2 py-2 text-left font-medium text-[#641368] hover:bg-purple-50'>
								<span className='flex h-10 w-10 items-center justify-center rounded-full bg-purple-100'>
									<UserPlus size={20} />
								</span>
								Add people
							</button>
						)}
						<ul className='min-h-[80px] flex-1 overflow-y-auto pb-2 [scrollbar-width:thin]'>
							{members.map((m) => {
								const admin = isAdminOf(chat, m._id);
								const isMe = m._id === me;
								return (
									<li key={m._id} className='flex items-center gap-3 px-5 py-2'>
										<img src={m.avatarUrl ? fileUrl(m.avatarUrl) : '/assets/person.jpg'} alt='' className='h-10 w-10 shrink-0 rounded-full object-cover' />
										<span className='min-w-0 flex-1'>
											<span className='block truncate font-medium capitalize text-gray-900'>{isMe ? 'You' : m.name}</span>
											<span className='block truncate text-xs text-gray-500'>{m.about}</span>
										</span>
										{admin && <span className='shrink-0 rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-semibold text-[#641368]'>Admin</span>}
										{amAdmin && !isMe && (
											<>
												<button type='button' disabled={!!busy} aria-label={admin ? `Remove ${m.name} as admin` : `Make ${m.name} an admin`} title={admin ? 'Remove as admin' : 'Make admin'} onClick={() => run(`admin-${m._id}`, () => api.patch(`/chats/${chat._id}/members/${m._id}`, { admin: !admin }))} className={iconButton}>
													{admin ? <ShieldOff size={18} /> : <ShieldCheck size={18} />}
												</button>
												<button type='button' disabled={!!busy} aria-label={`Remove ${m.name} from the group`} title='Remove from group' onClick={() => run(`remove-${m._id}`, () => api.delete(`/chats/${chat._id}/members/${m._id}`))} className={`${iconButton} hover:!text-red-600`}>
													<UserMinus size={18} />
												</button>
											</>
										)}
									</li>
								);
							})}
						</ul>
						<div className='border-t border-gray-100 px-4 py-3'>
							{confirmLeave ? (
								<div className='flex items-center justify-between gap-2'>
									<span className='text-sm text-gray-600'>Leave this group?</span>
									<span className='flex gap-2'>
										<button type='button' onClick={() => setConfirmLeave(false)} className='rounded-full px-4 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100'>
											Stay
										</button>
										<button type='button' disabled={busy === 'leave'} onClick={leave} className='rounded-full bg-red-600 px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50'>
											Leave
										</button>
									</span>
								</div>
							) : (
								<button type='button' onClick={() => setConfirmLeave(true)} className='flex items-center gap-2 text-sm font-medium text-red-600 hover:text-red-700'>
									<LogOut size={18} />
									Leave group
								</button>
							)}
						</div>
					</>
				)}
			</DialogContent>
		</Dialog>
	);
};
