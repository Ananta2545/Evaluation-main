import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { useAuth } from '~/context/AuthContext';
import { useE2EE } from '~/context/E2EEContext';

/** Logging out keeps the encryption key on this device (so logging in again needs no passphrase); on a shared computer, remove it */
export const LogoutDialog = ({ onClose }: { onClose: () => void }) => {
	const { logout } = useAuth();
	const { hasBackup, forgetKeys } = useE2EE();
	return (
		<Dialog open onOpenChange={(o) => !o && onClose()}>
			<DialogContent className='rounded-2xl border-purple-100 sm:max-w-md'>
				<DialogTitle className='text-xl font-bold text-[#641368]'>Log out</DialogTitle>
				<DialogDescription className='text-sm leading-relaxed text-gray-600'>
					Your encryption key stays on this device, so you can log back in without your recovery passphrase. On a shared or public computer, remove it too.{' '}
					{hasBackup ? 'You can restore it later with your recovery passphrase.' : <b>You have no backup, so removing it means losing your old messages.</b>}
				</DialogDescription>
				<div className='flex flex-col gap-2 pt-2'>
					<button type='button' onClick={logout} className='rounded-full bg-[#641368] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7a1a7e]'>
						Log out
					</button>
					<button
						type='button'
						onClick={async () => {
							await forgetKeys();
							logout();
						}}
						className='rounded-full border border-red-200 px-5 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50'
					>
						Log out and remove my keys from this device
					</button>
					<button type='button' onClick={onClose} className='rounded-full px-5 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100'>
						Cancel
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
