import { useState } from 'react';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '~/components/ui/dialog';
import type { Message } from '~/types';

interface Props {
	message: Message;
	onSave: (messageId: string, content: string) => Promise<boolean>;
	onClose: () => void;
}

export const EditMessageDialog = ({ message, onSave, onClose }: Props) => {
	const [text, setText] = useState(message.content);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	const content = text.trim();
	const canSave = !!content && content !== message.content.trim() && content.length <= 4000;

	const save = async (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (saving || !canSave) return;
		setSaving(true);
		setError('');
		const saved = await onSave(message._id, content);
		setSaving(false);
		if (saved) onClose();
		else setError('Could not save your edit. Check the error notification and try again.');
	};

	return (
		<Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
			<DialogContent className='max-w-md'>
				<DialogTitle>Edit message</DialogTitle>
				<DialogDescription>You can edit messages within 15 minutes of sending.</DialogDescription>
				<form onSubmit={save} className='space-y-4'>
					<label htmlFor='edit-message' className='sr-only'>Message text</label>
					<textarea
						id='edit-message'
						value={text}
						onChange={(event) => setText(event.target.value)}
						maxLength={4000}
						rows={4}
						disabled={saving}
						aria-describedby={error ? 'edit-message-error' : undefined}
						className='w-full resize-y rounded-md border border-gray-300 p-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-700'
					/>
					{/* Keep the draft open when saving fails. */}
					{error && <p id='edit-message-error' role='alert' className='text-sm text-red-600'>{error}</p>}
					<div className='flex justify-end gap-2'>
						<Button type='button' variant='outline' disabled={saving} onClick={onClose}>Cancel</Button>
						<Button type='submit' disabled={saving || !canSave}>{saving ? 'Saving…' : 'Save'}</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
};
