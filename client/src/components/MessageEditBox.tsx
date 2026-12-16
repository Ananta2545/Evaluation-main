import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { errorMessage } from '~/lib/api';
import type { Message } from '~/types';

// Same rules as the server (which enforces them): 15 minutes, 4000 characters, text only
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const MAX_EDIT_LENGTH = 4000;

/** Only my own, already sent, text-only messages that are younger than 15 minutes */
export const canEditMessage = (msg: Message, me: string) =>
	msg.sender === me &&
	!!msg.content &&
	!msg.attachments?.length &&
	msg.status !== 'sending' &&
	msg.status !== 'failed' &&
	Date.now() - new Date(msg.createdAt).getTime() < EDIT_WINDOW_MS;

interface Props {
	initial: string;
	onSave: (text: string) => Promise<void>;
	onCancel: () => void;
}

/** Inline editor inside the bubble. Enter saves, Shift+Enter is a new line, Esc cancels. */
export const MessageEditBox = ({ initial, onSave, onCancel }: Props) => {
	const [text, setText] = useState(initial);
	const [saving, setSaving] = useState(false);
	const busy = useRef(false); // blocks a double click or a double Enter before React re-renders

	const save = async () => {
		const next = text.trim();
		if (busy.current) return;
		if (!next) return toast.error('A message cannot be empty');
		if (next === initial.trim()) return onCancel();
		busy.current = true;
		setSaving(true);
		try {
			await onSave(next);
			onCancel();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not edit the message'));
			busy.current = false;
			setSaving(false);
		}
	};

	return (
		<div className='flex w-full min-w-[220px] flex-col gap-2'>
			<textarea
				autoFocus
				aria-label='Edit message'
				value={text}
				maxLength={MAX_EDIT_LENGTH}
				disabled={saving}
				rows={Math.min(6, Math.max(1, text.split('\n').length))}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Escape') onCancel();
					else if (e.key === 'Enter' && !e.shiftKey) {
						e.preventDefault();
						save();
					}
				}}
				className='w-full resize-none rounded-lg border border-purple-200 bg-white px-3 py-2 text-sm leading-relaxed text-gray-900 outline-none focus:border-purple-400 sm:text-base'
			/>
			<div className='flex justify-end gap-2'>
				<Button type='button' variant='ghost' size='sm' onClick={onCancel} disabled={saving}>
					Cancel
				</Button>
				<Button type='button' size='sm' onClick={save} disabled={saving || !text.trim()}>
					{saving ? 'Saving…' : 'Save'}
				</Button>
			</div>
		</div>
	);
};