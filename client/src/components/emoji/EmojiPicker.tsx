import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { MdInsertEmoticon } from 'react-icons/md';
import { Button } from '~/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { composerIconClass } from '~/components/chat-composer';
import { EMOJI_CATEGORIES } from './emojiData';
import { EmojiGrid } from './EmojiGrid';

interface EmojiPickerProps {
	onSelect: (emoji: string) => void;
	/** Puts the cursor back in the message box */
	onReturnFocus: () => void;
	disabled?: boolean;
}

// Keeps the message box focused (cursor visible, phone keyboard unchanged) while the mouse or finger uses the picker
const keepFocus = (event: MouseEvent) => event.preventDefault();

export const EmojiPicker = ({ onSelect, onReturnFocus, disabled }: EmojiPickerProps) => {
	const [open, setOpen] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const focusGridOnOpen = useRef(false);

	useEffect(() => {
		if (!open) return;
		if (focusGridOnOpen.current) panelRef.current?.querySelector<HTMLButtonElement>('[role="tabpanel"] button')?.focus();

		const onPointerDown = (event: PointerEvent) => {
			if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			setOpen(false);
			onReturnFocus();
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
		// Only when the panel opens or closes: a new onReturnFocus on each render must not move focus again
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open]);

	const toggle = (event: MouseEvent) => {
		// detail is 0 when the button was pressed with Enter or Space
		focusGridOnOpen.current = event.detail === 0;
		setOpen((prev) => !prev);
	};

	const select = (emoji: string, event: MouseEvent) => {
		onSelect(emoji);
		// A mouse user can then press Enter to send. Keyboard users stay in the grid; phones don't get a keyboard popping up.
		if (event.detail > 0 && window.matchMedia('(pointer: fine)').matches) onReturnFocus();
	};

	return (
		<div ref={rootRef}>
			<Button variant='ghost' size='icon' type='button' aria-label='Add emoji' title='Add emoji' aria-haspopup='dialog' aria-expanded={open} disabled={disabled} onMouseDown={keepFocus} onClick={toggle} className={composerIconClass}>
				<MdInsertEmoticon />
			</Button>
			{open && (
				// Positioned against the composer bar, not the button, so it never runs off a narrow screen
				<div ref={panelRef} role='dialog' aria-label='Emoji picker' onMouseDown={keepFocus} className='absolute bottom-full left-2 right-2 mb-2 rounded-2xl border border-gray-200 bg-white p-2 shadow-lg sm:left-4 sm:right-auto sm:w-80'>
					<Tabs defaultValue={EMOJI_CATEGORIES[0].id}>
						<TabsList className='grid w-full grid-cols-6'>
							{EMOJI_CATEGORIES.map(({ id, label, icon }) => (
								<TabsTrigger key={id} value={id} aria-label={label} title={label} className='px-0 text-lg'>
									{icon}
								</TabsTrigger>
							))}
						</TabsList>
						{EMOJI_CATEGORIES.map(({ id, emojis }) => (
							<TabsContent key={id} value={id} tabIndex={-1} className='max-h-48 overflow-y-auto'>
								<EmojiGrid emojis={emojis} onSelect={select} />
							</TabsContent>
						))}
					</Tabs>
				</div>
			)}
		</div>
	);
};
