import { useEffect, useState } from 'react';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

const MAX_LENGTH = 4000; // same limit as the server

interface EditMessageDialogProps {
	/** The message being edited, or null when the dialog is closed */
	message: { _id: string; content: string } | null;
	/** Saves the new text; rejects with an Error whose message is shown to the user */
	onSave: (id: string, text: string) => Promise<void>;
	onClose: () => void;
}

/** A small dialog to change the text of one of my messages. Enter saves, Shift+Enter adds a new line, Esc cancels. */
export const EditMessageDialog = ({ message, onSave, onClose }: EditMessageDialogProps) => {
	const [text, setText] = useState('');
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	// Start from the current text every time a message is opened
	useEffect(() => {
		setText(message?.content ?? '');
		setSaving(false);
		setError(null);
	}, [message]);

	const trimmed = text.trim();
	const unchanged = trimmed === (message?.content ?? '').trim();

	const save = async () => {
		if (!message || !trimmed || unchanged || saving) return;
		setSaving(true);
		setError(null);
		try {
			await onSave(message._id, trimmed);
			onClose();
		} catch (err) {
			// e.g. the 15 minutes ran out while the dialog was open: the server says so
			setError(err instanceof Error ? err.message : 'Could not edit the message');
			setSaving(false);
		}
	};

	return (
		<Dialog open={!!message} onOpenChange={(open) => !open && onClose()}>
			<DialogContent>
				<DialogTitle>Edit message</DialogTitle>
				<textarea
					autoFocus
					rows={4}
					maxLength={MAX_LENGTH}
					aria-label='Message text'
					value={text}
					onChange={(e) => setText(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Enter' && !e.shiftKey) {
							e.preventDefault();
							save();
						}
					}}
					className='w-full resize-none rounded-lg border border-gray-200 p-3 text-sm outline-none focus:ring-2 focus:ring-purple-200 sm:text-base'
				/>
				{error && <p className='text-sm text-red-600'>{error}</p>}
				<div className='flex justify-end gap-2'>
					<Button type='button' variant='outline' onClick={onClose}>
						Cancel
					</Button>
					<Button type='button' onClick={save} disabled={!trimmed || unchanged || saving}>
						{saving ? 'Saving…' : 'Save'}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
