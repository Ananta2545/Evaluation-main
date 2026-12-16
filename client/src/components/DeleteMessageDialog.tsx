import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '~/components/ui/dialog';
import type { DeleteScope } from '~/types';

const COPY: Record<DeleteScope, { title: string; text: string }> = {
	me: { title: 'Delete for me?', text: 'The message disappears from your chat only. The other person still has it.' },
	everyone: { title: 'Delete for everyone?', text: 'Both of you will see "This message was deleted" instead. Files in the message are removed too.' },
};

interface DeleteMessageDialogProps {
	scope: DeleteScope;
	/** Resolves to false when the message could not be deleted: the dialog stays open, to try again */
	onConfirm: () => Promise<boolean>;
	onClose: () => void;
}

/** Asks before deleting, because there is no way back */
export const DeleteMessageDialog = ({ scope, onConfirm, onClose }: DeleteMessageDialogProps) => {
	const [busy, setBusy] = useState(false);

	const confirm = async () => {
		setBusy(true);
		if (await onConfirm()) onClose();
		else setBusy(false);
	};

	return (
		<Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
			<DialogContent className='max-w-[calc(100vw-2rem)] rounded-2xl border-purple-100 sm:max-w-sm'>
				<DialogTitle className='pr-6 text-[#641368]'>{COPY[scope].title}</DialogTitle>
				<DialogDescription>{COPY[scope].text}</DialogDescription>
				<DialogFooter className='gap-2 sm:space-x-0'>
					<Button variant='outline' type='button' disabled={busy} onClick={onClose}>
						Cancel
					</Button>
					<Button variant='destructive' type='button' disabled={busy} onClick={confirm}>
						{busy && <LoaderCircle className='animate-spin' />}
						Delete
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
