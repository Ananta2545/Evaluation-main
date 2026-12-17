import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Camera, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, errorMessage, fileUrl } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { INBOX_KEY } from '~/hooks/useChatInbox';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';

export const ProfileDialog = ({ onClose }: { onClose: () => void }) => {
	const { user } = useAuth();
	const qc = useQueryClient();
	const [name, setName] = useState(user?.name || '');
	const [about, setAbout] = useState(user?.about || '');
	const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl || '');
	const fileRef = useRef<HTMLInputElement>(null);

	const save = useMutation({
		mutationFn: async () => (await api.patch('/users/me', { name, about })).data.user,
		onSuccess: (u) => {
			// refresh auth/me by reloading page state simply; update localStorage-less auth via query invalidation
			qc.invalidateQueries({ queryKey: INBOX_KEY });
			toast.success('Profile updated');
			// update AuthContext by poking /auth/me consumers via a soft reload of user state
			window.dispatchEvent(new CustomEvent('profile-updated', { detail: u }));
			onClose();
		},
		onError: (err) => toast.error(errorMessage(err, 'Could not update profile')),
	});

	const upload = useMutation({
		mutationFn: async (file: File) => {
			const form = new FormData();
			form.append('avatar', file);
			return (await api.post('/users/me/avatar', form)).data.user;
		},
		onSuccess: (u) => {
			setAvatarUrl(u.avatarUrl || '');
			qc.invalidateQueries({ queryKey: INBOX_KEY });
			window.dispatchEvent(new CustomEvent('profile-updated', { detail: u }));
			toast.success('Avatar updated');
		},
		onError: (err) => toast.error(errorMessage(err, 'Could not upload avatar')),
	});

	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='max-w-md'>
				<DialogTitle>Your profile</DialogTitle>
				<div className='flex flex-col items-center gap-4 pt-2'>
					<button type='button' onClick={() => fileRef.current?.click()} className='relative rounded-full' aria-label='Change avatar'>
						<img src={avatarUrl ? fileUrl(avatarUrl) : '/assets/person.jpg'} alt='avatar' className='h-24 w-24 rounded-full object-cover border' onError={(e) => { e.currentTarget.src = '/assets/person.jpg'; }} />
						<span className='absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-[#641368] text-white shadow'>
							{upload.isPending ? <Loader2 size={14} className='animate-spin' /> : <Camera size={14} />}
						</span>
					</button>
					<input ref={fileRef} type='file' accept='image/png,image/jpeg,image/gif,image/webp' className='hidden' onChange={(e) => { const f = e.target.files?.[0]; e.target.value=''; if (f) upload.mutate(f); }} />
					<div className='w-full space-y-3'>
						<label className='block text-sm font-medium text-gray-700'>Name
							<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className='mt-1' />
						</label>
						<label className='block text-sm font-medium text-gray-700'>About
							<Input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={140} className='mt-1' />
						</label>
					</div>
					<div className='flex w-full justify-end gap-2'>
						<Button variant='ghost' onClick={onClose}>Cancel</Button>
						<Button onClick={() => save.mutate()} disabled={save.isPending || !name.trim()}>{save.isPending ? 'Saving...' : 'Save'}</Button>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
};
