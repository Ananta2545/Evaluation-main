import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import type { DeleteScope } from '~/types';

interface DeleteMessageDialogProps {
	open: boolean;
	/** offer "Delete for everyone": my own message, still within the time limit */
	forEveryone: boolean;
	/** shown when "Delete for everyone" is not offered, saying why */
	note?: string | null;
	/** resolves to true when the server deleted it */
	onDelete: (scope: DeleteScope) => Promise<boolean>;
	onClose: () => void;
}

/** "Delete message?" with "Delete for me" and, when allowed, "Delete for everyone" */
export const DeleteMessageDialog = ({ open, forEveryone, note, onDelete, onClose }: DeleteMessageDialogProps) => {
	const [busy, setBusy] = useState<DeleteScope | null>(null);

	const run = async (scope: DeleteScope) => {
		if (busy) return; // a second click while the first one is on its way
		setBusy(scope);
		const ok = await onDelete(scope);
		setBusy(null);
		if (ok) onClose();
	};

	const spinner = <LoaderCircle className='animate-spin' />;

	return (
		<Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
			<DialogContent className='max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-sm'>
				<DialogHeader>
					<DialogTitle>Delete message?</DialogTitle>
					<DialogDescription>
						{forEveryone ? '"Delete for everyone" removes it, and any files, for both of you.' : 'It will be removed from this chat on your devices only.'}
						{note && <span className='mt-1.5 block text-xs'>{note}</span>}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter className='gap-2 sm:space-x-0'>
					<Button variant='ghost' onClick={onClose} disabled={!!busy}>
						Cancel
					</Button>
					<Button variant='outline' className='text-[#641368]' onClick={() => run('me')} disabled={!!busy}>
						{busy === 'me' && spinner}
						Delete for me
					</Button>
					{forEveryone && (
						<Button variant='destructive' onClick={() => run('everyone')} disabled={!!busy}>
							{busy === 'everyone' && spinner}
							Delete for everyone
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
