import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import { PassphraseFields } from '~/components/EncryptionGate';
import { useE2EE } from '~/context/E2EEContext';
import { errorMessage } from '~/lib/api';

/** A reminder (until it is done) that the key has no backup: losing this device would lose the old messages */
export const KeyBackupBanner = () => {
	const { status, hasBackup, backUp } = useE2EE();
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	if (status !== 'ready' || hasBackup) return null;

	const save = async (passphrase: string) => {
		setBusy(true);
		try {
			await backUp(passphrase);
			toast.success('Your keys are backed up');
			setOpen(false);
		} catch (err) {
			toast.error(errorMessage(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<button type='button' onClick={() => setOpen(true)} className='flex w-full items-center gap-2 bg-amber-50 px-4 py-2 text-left text-xs text-amber-900 hover:bg-amber-100'>
				<ShieldAlert size={16} className='shrink-0' />
				<span>
					Your encryption key has no backup. <b className='underline'>Back it up</b>
				</span>
			</button>
			{open && (
				<Dialog open onOpenChange={(o) => !o && setOpen(false)}>
					<DialogContent className='rounded-2xl border-purple-100 sm:max-w-md'>
						<DialogTitle className='text-xl font-bold text-[#641368]'>Back up your keys</DialogTitle>
						<DialogDescription className='text-sm leading-relaxed text-gray-600'>Choose a recovery passphrase. It protects a copy of your key that is stored on the server; only the passphrase can open it, and we never see it. Forget it and nobody can recover your old messages.</DialogDescription>
						<PassphraseFields label='Back up' busy={busy} onSubmit={save} />
					</DialogContent>
				</Dialog>
			)}
		</>
	);
};
