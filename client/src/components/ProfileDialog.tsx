import { Camera, Loader2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { useAuth } from '~/context/AuthContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { User } from '~/types';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_NAME_LENGTH = 60;
const MAX_ABOUT_LENGTH = 140;
const FALLBACK_AVATAR = '/assets/person.jpg';

const isValidAvatarFile = (file: File) => file.type.startsWith('image/') && file.type !== 'image/svg+xml';

/** Modal dialog to edit the logged-in user's name, about text, and avatar picture */
export const ProfileDialog = ({ onClose }: { onClose: () => void }) => {
	const { user, updateUser } = useAuth();
	const fileInputRef = useRef<HTMLInputElement>(null);

	const [name, setName] = useState(user?.name || '');
	const [about, setAbout] = useState(user?.about || '');
	const [selectedFile, setSelectedFile] = useState<File | null>(null);
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [removeAvatar, setRemoveAvatar] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		return () => {
			if (previewUrl) URL.revokeObjectURL(previewUrl);
		};
	}, [previewUrl]);

	const clearSelectedFile = () => {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		setPreviewUrl(null);
		setSelectedFile(null);
	};

	const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = '';
		if (!file) return;

		if (!isValidAvatarFile(file)) {
			const msg = 'Please choose a valid image file (PNG, JPG, GIF, or WebP)';
			setError(msg);
			toast.error(msg);
			return;
		}
		if (file.size > MAX_AVATAR_BYTES) {
			const msg = 'Avatar image must be 5 MB or smaller';
			setError(msg);
			toast.error(msg);
			return;
		}

		setError(null);
		setRemoveAvatar(false);
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		setSelectedFile(file);
		setPreviewUrl(URL.createObjectURL(file));
	};

	const handleRemoveAvatar = () => {
		clearSelectedFile();
		setRemoveAvatar(true);
		setError(null);
	};

	const trimmedName = name.trim();
	const trimmedAbout = about.trim();
	const hasCurrentAvatar = !removeAvatar && (!!previewUrl || !!user?.avatarUrl);
	const avatarSrc = previewUrl ? previewUrl : removeAvatar ? FALLBACK_AVATAR : user?.avatarUrl ? fileUrl(user.avatarUrl) : FALLBACK_AVATAR;

	const hasChanges =
		trimmedName !== (user?.name || '') ||
		trimmedAbout !== (user?.about || '') ||
		!!selectedFile ||
		(removeAvatar && !!user?.avatarUrl);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (saving) return;

		if (!trimmedName || trimmedName.length > MAX_NAME_LENGTH) {
			setError(`Please enter your name (1-${MAX_NAME_LENGTH} characters)`);
			return;
		}
		if (trimmedAbout.length > MAX_ABOUT_LENGTH) {
			setError(`About must be at most ${MAX_ABOUT_LENGTH} characters`);
			return;
		}

		setSaving(true);
		setError(null);
		try {
			let data: { user: User };
			if (selectedFile) {
				const form = new FormData();
				form.append('name', trimmedName);
				form.append('about', trimmedAbout);
				form.append('avatar', selectedFile);
				({ data } = await api.patch('/users/me', form));
			} else {
				({ data } = await api.patch('/users/me', {
					name: trimmedName,
					about: trimmedAbout,
					...(removeAvatar ? { removeAvatar: true } : {}),
				}));
			}

			updateUser(data.user);
			toast.success('Profile updated');
			onClose();
		} catch (err) {
			const msg = errorMessage(err, 'Could not update profile');
			setError(msg);
			toast.error(msg);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
			<DialogContent className='max-h-[90dvh] overflow-y-auto rounded-2xl border-purple-100 sm:max-w-md'>
				<DialogTitle className='text-xl font-bold text-[#641368]'>Your profile</DialogTitle>

				<form onSubmit={handleSubmit} className='space-y-5 pt-1'>
					<div className='flex flex-col items-center gap-3'>
						<div className='relative'>
							<img
								src={avatarSrc}
								alt={user?.name || 'Your avatar'}
								className='h-24 w-24 rounded-full border-2 border-purple-100 object-cover shadow-sm'
								onError={(e) => {
									e.currentTarget.src = FALLBACK_AVATAR;
								}}
							/>
							<button
								type='button'
								disabled={saving}
								onClick={() => fileInputRef.current?.click()}
								aria-label='Change avatar picture'
								title='Change avatar picture'
								className='absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-[#641368] text-white shadow-md transition-colors hover:bg-[#7a1a7e] disabled:opacity-50'
							>
								<Camera size={16} />
							</button>
						</div>

						<input
							ref={fileInputRef}
							type='file'
							accept='image/png,image/jpeg,image/webp,image/gif'
							className='hidden'
							onChange={handleFileChange}
						/>

						<div className='flex items-center gap-2'>
							<Button type='button' variant='outline' size='sm' disabled={saving} onClick={() => fileInputRef.current?.click()}>
								{hasCurrentAvatar ? 'Change photo' : 'Upload photo'}
							</Button>
							{hasCurrentAvatar && (
								<Button type='button' variant='ghost' size='sm' disabled={saving} onClick={handleRemoveAvatar} className='text-red-600 hover:bg-red-50 hover:text-red-700'>
									<Trash2 size={14} />
									Remove
								</Button>
							)}
						</div>
					</div>

					<div className='space-y-1.5'>
						<div className='flex items-center justify-between'>
							<Label htmlFor='profile-name'>Name</Label>
							<span className='text-xs text-gray-400'>{name.length}/{MAX_NAME_LENGTH}</span>
						</div>
						<Input
							id='profile-name'
							value={name}
							onChange={(e) => setName(e.target.value)}
							maxLength={MAX_NAME_LENGTH}
							disabled={saving}
							placeholder='Your name'
							required
						/>
					</div>

					<div className='space-y-1.5'>
						<div className='flex items-center justify-between'>
							<Label htmlFor='profile-about'>About</Label>
							<span className='text-xs text-gray-400'>{about.length}/{MAX_ABOUT_LENGTH}</span>
						</div>
						<textarea
							id='profile-about'
							rows={3}
							value={about}
							onChange={(e) => setAbout(e.target.value)}
							maxLength={MAX_ABOUT_LENGTH}
							disabled={saving}
							placeholder='Tell people a little about yourself'
							className='w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-customPurple disabled:cursor-not-allowed disabled:opacity-50'
						/>
					</div>

					{user?.email && (
						<div className='space-y-1'>
							<Label className='text-xs text-gray-500'>Email</Label>
							<p className='truncate rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-600'>{user.email}</p>
						</div>
					)}

					{error && <p className='rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600' role='alert'>{error}</p>}

					<div className='flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end'>
						<Button type='button' variant='outline' disabled={saving} onClick={onClose}>
							Cancel
						</Button>
						<Button type='submit' disabled={saving || !hasChanges || !trimmedName}>
							{saving && <Loader2 className='animate-spin' />}
							{saving ? 'Saving…' : 'Save changes'}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
};
