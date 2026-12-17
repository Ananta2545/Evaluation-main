import { useQueryClient } from '@tanstack/react-query';
import { Loader2, LogOut, MoreVertical, Plus, Search, ShieldCheck, ShieldOff, Trash2, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { useUserSearch } from '~/hooks/useUserSearch';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { ChatSummary } from '~/types';
import { groupNameSchema } from '~/utils/groupValidation';

export const GroupInfoDialog = ({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) => {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const me = user?._id || '';
	const isAdmin = (chat.admins || []).includes(me);
	const participants = chat.participants || [];

	const [name, setName] = useState(chat.name || '');
	const [renameError, setRenameError] = useState<string | null>(null);
	const [savingName, setSavingName] = useState(false);
	const [search, setSearch] = useState('');
	const { users: searchedUsers, loading: searching } = useUserSearch(search, isAdmin);
	const [busyUser, setBusyUser] = useState<string | null>(null);
	const [leaving, setLeaving] = useState(false);

	useEffect(() => {
		setName(chat.name || '');
		setRenameError(null);
	}, [chat.name]);

	const memberIds = new Set(participants.map((p) => p._id));
	const candidates = searchedUsers.filter((u) => !memberIds.has(u._id));

	const syncChat = (updated: ChatSummary) => {
		queryClient.setQueryData(['chat', updated._id], updated);
		queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => prev.map((c) => (c._id === updated._id ? { ...c, ...updated } : c)));
	};

	const handleRename = async (e: React.FormEvent) => {
		e.preventDefault();
		if (savingName) return;
		const parsed = groupNameSchema.safeParse(name);
		if (!parsed.success) {
			setRenameError(parsed.error.issues[0]?.message || 'Invalid group name');
			return;
		}
		if (parsed.data === chat.name) return;
		setRenameError(null);
		setSavingName(true);
		try {
			const { data } = await api.patch(`/chats/${chat._id}`, { name: parsed.data });
			syncChat(data.chat as ChatSummary);
			toast.success('Group renamed');
		} catch (err) {
			toast.error(errorMessage(err));
		} finally {
			setSavingName(false);
		}
	};

	const handleAdd = async (userId: string) => {
		setBusyUser(userId);
		try {
			const { data } = await api.post(`/chats/${chat._id}/members`, { userIds: [userId] });
			syncChat(data.chat as ChatSummary);
		} catch (err) {
			toast.error(errorMessage(err));
		} finally {
			setBusyUser(null);
		}
	};

	const handleRemove = async (userId: string) => {
		const isSelf = userId === me;
		if (isSelf) setLeaving(true);
		else setBusyUser(userId);
		try {
			const { data } = await api.delete(`/chats/${chat._id}/members/${userId}`);
			if (isSelf) {
				queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev = []) => prev.filter((c) => c._id !== chat._id));
				onClose();
				navigate('/chats');
			} else if (data.chat) {
				syncChat(data.chat as ChatSummary);
			}
		} catch (err) {
			toast.error(errorMessage(err));
			setLeaving(false);
		} finally {
			setBusyUser(null);
		}
	};

	const handleSetAdmin = async (userId: string, admin: boolean) => {
		setBusyUser(userId);
		try {
			const { data } = await api.patch(`/chats/${chat._id}/admins/${userId}`, { admin });
			syncChat(data.chat as ChatSummary);
		} catch (err) {
			toast.error(errorMessage(err));
		} finally {
			setBusyUser(null);
		}
	};

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='flex max-h-[85dvh] flex-col gap-4 overflow-hidden rounded-2xl border-purple-100 p-5 sm:max-w-md'>
				<div className='flex items-center gap-3 pr-6'>
					<div className='flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-purple-100 text-[#641368]'>
						<Users size={22} />
					</div>
					<div className='min-w-0 flex-1'>
						<DialogTitle className='truncate text-lg font-bold text-gray-900'>{chat.name}</DialogTitle>
						<p className='text-xs text-gray-500'>{participants.length} members</p>
					</div>
				</div>

				{isAdmin && (
					<form onSubmit={handleRename} noValidate>
						<div className='flex gap-2'>
							<input
								value={name}
								onChange={(e) => {
									setName(e.target.value);
									if (renameError) setRenameError(null);
								}}
								placeholder='Group name'
								aria-label='Edit group name'
								aria-invalid={!!renameError}
								className={`h-9 min-w-0 flex-1 rounded-lg border px-3 text-sm outline-none ${
									renameError ? 'border-red-400 bg-red-50/40 focus:border-red-500' : 'border-gray-200 focus:border-purple-400'
								}`}
							/>
							<Button type='submit' size='sm' disabled={name.trim() === chat.name || savingName} className='bg-[#641368] text-white hover:bg-[#7a1a7e]'>
								{savingName ? <Loader2 className='h-4 w-4 animate-spin' /> : 'Save'}
							</Button>
						</div>
						{renameError && <p className='mt-1 text-xs text-red-600'>{renameError}</p>}
					</form>
				)}

				<div className='min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 [scrollbar-width:thin]'>
					<div>
						<h3 className='mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500'>Members</h3>
						<ul className='space-y-1'>
							{participants.map((m) => {
								const isCreator = chat.createdBy === m._id;
								const memberIsAdmin = (chat.admins || []).includes(m._id);
								const online = m._id === me || onlineUsers.has(m._id) || !!m.online;
								const canManage = isAdmin && m._id !== me && !isCreator;
								const canPromote = canManage && !memberIsAdmin;
								const canDemote = canManage && memberIsAdmin;
								const canRemove = canManage;
								const hasMenu = canManage;
								return (
									<li key={m._id} className='flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-gray-50'>
										<div className='relative shrink-0'>
											<img src={m.avatarUrl ? fileUrl(m.avatarUrl) : '/assets/person.jpg'} alt={m.name} className='h-9 w-9 rounded-full object-cover' />
											{online && <span className='absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white bg-green-500' />}
										</div>
										<div className='min-w-0 flex-1'>
											<p className='truncate text-sm font-medium capitalize text-gray-900'>
												{m.name}
												{m._id === me ? ' (You)' : ''}
											</p>
										</div>
										{memberIsAdmin && <span className='rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-medium text-[#641368]'>Admin</span>}
										{hasMenu && (
											<DropdownMenu>
												<DropdownMenuTrigger asChild>
													<button
														type='button'
														aria-label={`Manage ${m.name}`}
														disabled={busyUser === m._id}
														className='rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50'
													>
														{busyUser === m._id ? <Loader2 size={15} className='animate-spin' /> : <MoreVertical size={15} />}
													</button>
												</DropdownMenuTrigger>
												<DropdownMenuContent align='end' className='z-[250] w-48 rounded-xl border-gray-200 p-1 shadow-lg'>
													{canPromote && (
														<DropdownMenuItem onSelect={() => handleSetAdmin(m._id, true)} className='cursor-pointer gap-2 rounded-lg text-sm'>
															<ShieldCheck size={15} className='text-[#641368]' />
															Make group admin
														</DropdownMenuItem>
													)}
													{canDemote && (
														<DropdownMenuItem onSelect={() => handleSetAdmin(m._id, false)} className='cursor-pointer gap-2 rounded-lg text-sm'>
															<ShieldOff size={15} className='text-gray-500' />
															Dismiss as admin
														</DropdownMenuItem>
													)}
													{canRemove && (
														<DropdownMenuItem onSelect={() => handleRemove(m._id)} className='cursor-pointer gap-2 rounded-lg text-sm text-red-600 focus:bg-red-50 focus:text-red-700'>
															<Trash2 size={15} />
															Remove from group
														</DropdownMenuItem>
													)}
												</DropdownMenuContent>
											</DropdownMenu>
										)}
									</li>
								);
							})}
						</ul>
					</div>

					{isAdmin && (
						<div>
							<h3 className='mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500'>Add members</h3>
							<label className='mb-2 flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 text-gray-500 focus-within:border-purple-400 focus-within:bg-white'>
								<Search size={15} />
								<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder='Search people to add' className='min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none' />
							</label>
							{searching ? (
								<div className='flex justify-center py-3'>
									<Loader2 className='h-4 w-4 animate-spin text-purple-500' />
								</div>
							) : candidates.length === 0 ? (
								<p className='py-2 text-xs text-gray-400'>No users available to add</p>
							) : (
								<ul className='space-y-1'>
									{candidates.map((u) => (
										<li key={u._id} className='flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-gray-50'>
											<img src={u.avatarUrl ? fileUrl(u.avatarUrl) : '/assets/person.jpg'} alt={u.name} className='h-8 w-8 shrink-0 rounded-full object-cover' />
											<span className='min-w-0 flex-1 truncate text-sm capitalize text-gray-800'>{u.name}</span>
											<button
												type='button'
												disabled={busyUser === u._id}
												onClick={() => handleAdd(u._id)}
												className='inline-flex items-center gap-1 rounded-full bg-purple-50 px-2.5 py-1 text-xs font-medium text-[#641368] hover:bg-purple-100 disabled:opacity-50'
											>
												{busyUser === u._id ? <Loader2 size={12} className='animate-spin' /> : <Plus size={12} />}
												Add
											</button>
										</li>
									))}
								</ul>
							)}
						</div>
					)}
				</div>

				<button
					type='button'
					disabled={leaving}
					onClick={() => handleRemove(me)}
					className='flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-red-200 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50'
				>
					{leaving ? <Loader2 size={15} className='animate-spin' /> : <LogOut size={15} />}
					Leave group
				</button>
			</DialogContent>
		</Dialog>
	);
};
