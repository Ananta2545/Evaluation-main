import { useState } from 'react';

type Props = { initialText: string; onSave: (text: string) => Promise<void>; onCancel: () => void };

/** The text box shown inside a bubble while its message is being edited. Enter saves, Escape cancels. */
const EditMessageForm = ({ initialText, onSave, onCancel }: Props) => {
	const [text, setText] = useState(initialText);
	const [saving, setSaving] = useState(false);

	const save = async () => {
		if (!text.trim() || saving) return;
		setSaving(true);
		await onSave(text.trim());
		setSaving(false);
	};

	return (
		<div className='w-64 max-w-full sm:w-80'>
			<textarea
				autoFocus
				aria-label='Edit message'
				maxLength={4000}
				rows={3}
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === 'Escape') onCancel();
					if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
						e.preventDefault();
						save();
					}
				}}
				className='w-full resize-none rounded-lg border border-purple-300 bg-white p-2 text-sm text-gray-900'
			/>
			<div className='mt-1 flex justify-end gap-3 text-xs font-medium'>
				<button type='button' onClick={onCancel} className='text-gray-600'>
					Cancel
				</button>
				<button type='button' onClick={save} disabled={saving || !text.trim()} className='text-purple-700 disabled:opacity-50'>
					{saving ? 'Saving…' : 'Save'}
				</button>
			</div>
		</div>
	);
};

export default EditMessageForm;
