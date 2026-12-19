import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { MdOutlineEmojiEmotions } from 'react-icons/md';
import { Button } from '~/components/ui/button';
import { composerIconClass } from '~/components/chat-composer';

interface EmojiItem {
	char: string;
	label: string;
}

interface EmojiCategory {
	id: string;
	label: string;
	icon: string;
	emojis: EmojiItem[];
}

const EMOJI_CATEGORIES: EmojiCategory[] = [
	{
		id: 'smileys',
		label: 'Smileys',
		icon: '😀',
		emojis: [
			{ char: '😀', label: 'Grinning face' },
			{ char: '😃', label: 'Smiling face with big eyes' },
			{ char: '😄', label: 'Smiling face with smiling eyes' },
			{ char: '😁', label: 'Beaming face' },
			{ char: '😆', label: 'Laughing face' },
			{ char: '😅', label: 'Grinning face with sweat' },
			{ char: '😂', label: 'Face with tears of joy' },
			{ char: '🤣', label: 'Rolling on the floor laughing' },
			{ char: '😊', label: 'Smiling face with rosy cheeks' },
			{ char: '😇', label: 'Smiling face with halo' },
			{ char: '🙂', label: 'Slightly smiling face' },
			{ char: '😉', label: 'Winking face' },
			{ char: '😌', label: 'Relieved face' },
			{ char: '😍', label: 'Smiling face with heart-eyes' },
			{ char: '🥰', label: 'Smiling face with hearts' },
			{ char: '😘', label: 'Face blowing a kiss' },
			{ char: '😋', label: 'Face savoring food' },
			{ char: '😜', label: 'Winking face with tongue' },
			{ char: '😎', label: 'Smiling face with sunglasses' },
			{ char: '🥳', label: 'Partying face' },
			{ char: '🤩', label: 'Star-struck' },
			{ char: '🤔', label: 'Thinking face' },
			{ char: '😢', label: 'Crying face' },
			{ char: '😭', label: 'Loudly crying face' },
		],
	},
	{
		id: 'gestures',
		label: 'Gestures',
		icon: '👍',
		emojis: [
			{ char: '👍', label: 'Thumbs up' },
			{ char: '👎', label: 'Thumbs down' },
			{ char: '👏', label: 'Clapping hands' },
			{ char: '🙌', label: 'Raising hands' },
			{ char: '🤝', label: 'Handshake' },
			{ char: '🙏', label: 'Folded hands' },
			{ char: '✌️', label: 'Victory hand' },
			{ char: '🤞', label: 'Crossed fingers' },
			{ char: '👌', label: 'OK hand' },
			{ char: '👋', label: 'Waving hand' },
			{ char: '💪', label: 'Flexed biceps' },
			{ char: '🫶', label: 'Heart hands' },
			{ char: '☝️', label: 'Index pointing up' },
			{ char: '🤙', label: 'Call me hand' },
			{ char: '🫡', label: 'Saluting face' },
			{ char: '🤗', label: 'Hugging face' },
		],
	},
	{
		id: 'hearts',
		label: 'Hearts',
		icon: '❤️',
		emojis: [
			{ char: '❤️', label: 'Red heart' },
			{ char: '🧡', label: 'Orange heart' },
			{ char: '💛', label: 'Yellow heart' },
			{ char: '💚', label: 'Green heart' },
			{ char: '💙', label: 'Blue heart' },
			{ char: '💜', label: 'Purple heart' },
			{ char: '🖤', label: 'Black heart' },
			{ char: '🤍', label: 'White heart' },
			{ char: '💔', label: 'Broken heart' },
			{ char: '❤️‍🔥', label: 'Heart on fire' },
			{ char: '💕', label: 'Two hearts' },
			{ char: '💞', label: 'Revolving hearts' },
			{ char: '💓', label: 'Beating heart' },
			{ char: '💗', label: 'Growing heart' },
			{ char: '💖', label: 'Sparkling heart' },
			{ char: '💘', label: 'Heart with arrow' },
		],
	},
	{
		id: 'celebration',
		label: 'Celebration',
		icon: '🎉',
		emojis: [
			{ char: '🎉', label: 'Party popper' },
			{ char: '🎊', label: 'Confetti ball' },
			{ char: '✨', label: 'Sparkles' },
			{ char: '🔥', label: 'Fire' },
			{ char: '⭐', label: 'Star' },
			{ char: '🌟', label: 'Glowing star' },
			{ char: '💯', label: 'Hundred points' },
			{ char: '🏆', label: 'Trophy' },
			{ char: '🥇', label: 'First place medal' },
			{ char: '🎯', label: 'Direct hit' },
			{ char: '🚀', label: 'Rocket' },
			{ char: '💡', label: 'Light bulb' },
			{ char: '🎵', label: 'Musical note' },
			{ char: '🎶', label: 'Musical notes' },
			{ char: '🎁', label: 'Wrapped gift' },
			{ char: '🎈', label: 'Balloon' },
		],
	},
	{
		id: 'objects',
		label: 'Food & Objects',
		icon: '☕',
		emojis: [
			{ char: '☕', label: 'Hot beverage' },
			{ char: '🍕', label: 'Pizza' },
			{ char: '🍔', label: 'Hamburger' },
			{ char: '🍟', label: 'French fries' },
			{ char: '🍰', label: 'Shortcake' },
			{ char: '🍩', label: 'Doughnut' },
			{ char: '🍺', label: 'Beer mug' },
			{ char: '🥂', label: 'Clinking glasses' },
			{ char: '📱', label: 'Mobile phone' },
			{ char: '💻', label: 'Laptop' },
			{ char: '📸', label: 'Camera with flash' },
			{ char: '🎧', label: 'Headphone' },
			{ char: '📚', label: 'Books' },
			{ char: '✈️', label: 'Airplane' },
			{ char: '🌈', label: 'Rainbow' },
			{ char: '☀️', label: 'Sun' },
		],
	},
];

const GRID_COLUMNS = 8;

interface EmojiPickerProps {
	onSelect: (emoji: string) => void;
	disabled?: boolean;
}

export const EmojiPicker = ({ onSelect, disabled }: EmojiPickerProps) => {
	const [open, setOpen] = useState(false);
	const [activeCategoryId, setActiveCategoryId] = useState(EMOJI_CATEGORIES[0].id);
	const containerRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
	const emojiRefs = useRef<(HTMLButtonElement | null)[]>([]);

	const activeCategory = EMOJI_CATEGORIES.find((c) => c.id === activeCategoryId) ?? EMOJI_CATEGORIES[0];

	useEffect(() => {
		if (!open) return;

		const handlePointerDown = (event: MouseEvent | TouchEvent) => {
			if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
				setOpen(false);
			}
		};

		const handleEscape = (event: globalThis.KeyboardEvent) => {
			if (event.key === 'Escape') {
				event.preventDefault();
				setOpen(false);
				triggerRef.current?.focus();
			}
		};

		document.addEventListener('mousedown', handlePointerDown);
		document.addEventListener('touchstart', handlePointerDown);
		document.addEventListener('keydown', handleEscape);
		return () => {
			document.removeEventListener('mousedown', handlePointerDown);
			document.removeEventListener('touchstart', handlePointerDown);
			document.removeEventListener('keydown', handleEscape);
		};
	}, [open]);

	useEffect(() => {
		if (!open) return;
		const frame = requestAnimationFrame(() => {
			emojiRefs.current[0]?.focus();
		});
		return () => cancelAnimationFrame(frame);
	}, [open]);

	const handleSelect = (char: string) => {
		onSelect(char);
		setOpen(false);
	};

	const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
		event.preventDefault();
		const delta = event.key === 'ArrowRight' ? 1 : -1;
		const nextIndex = (index + delta + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length;
		setActiveCategoryId(EMOJI_CATEGORIES[nextIndex].id);
		tabRefs.current[nextIndex]?.focus();
	};

	const handleEmojiKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const total = activeCategory.emojis.length;
		let nextIndex: number | null = null;

		if (event.key === 'ArrowRight') nextIndex = (index + 1) % total;
		else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + total) % total;
		else if (event.key === 'ArrowDown') nextIndex = index + GRID_COLUMNS < total ? index + GRID_COLUMNS : index;
		else if (event.key === 'ArrowUp') nextIndex = index - GRID_COLUMNS >= 0 ? index - GRID_COLUMNS : index;
		else if (event.key === 'Home') nextIndex = 0;
		else if (event.key === 'End') nextIndex = total - 1;

		if (nextIndex !== null) {
			event.preventDefault();
			emojiRefs.current[nextIndex]?.focus();
		}
	};

	return (
		<div ref={containerRef} className='relative'>
			<Button
				ref={triggerRef}
				variant='ghost'
				size='icon'
				type='button'
				disabled={disabled}
				aria-label='Insert emoji'
				title='Insert emoji'
				aria-haspopup='dialog'
				aria-expanded={open}
				onClick={() => setOpen((prev) => !prev)}
				className={composerIconClass}
			>
				<MdOutlineEmojiEmotions />
			</Button>

			{open && (
				<div
					role='dialog'
					aria-label='Emoji picker'
					className='absolute bottom-full left-0 z-50 mb-2 w-72 rounded-2xl border border-gray-200 bg-white p-2 shadow-xl sm:w-80'
				>
					<div role='tablist' aria-label='Emoji categories' className='mb-2 flex items-center gap-1 border-b border-gray-100 pb-1.5'>
						{EMOJI_CATEGORIES.map((category, idx) => {
							const isActive = category.id === activeCategory.id;
							return (
								<button
									key={category.id}
									ref={(el) => {
										tabRefs.current[idx] = el;
									}}
									type='button'
									role='tab'
									aria-selected={isActive}
									aria-label={category.label}
									title={category.label}
									onClick={() => setActiveCategoryId(category.id)}
									onKeyDown={(e) => handleTabKeyDown(e, idx)}
									className={`flex h-8 flex-1 items-center justify-center rounded-lg text-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 ${
										isActive ? 'bg-purple-100 text-purple-800' : 'hover:bg-gray-100'
									}`}
								>
									<span aria-hidden='true'>{category.icon}</span>
								</button>
							);
						})}
					</div>

					<div role='tabpanel' aria-label={activeCategory.label}>
						<p className='mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400'>{activeCategory.label}</p>
						<div className='grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto p-0.5'>
							{activeCategory.emojis.map((emoji, idx) => (
								<button
									key={emoji.char}
									ref={(el) => {
										emojiRefs.current[idx] = el;
									}}
									type='button'
									aria-label={emoji.label}
									title={emoji.label}
									onClick={() => handleSelect(emoji.char)}
									onKeyDown={(e) => handleEmojiKeyDown(e, idx)}
									className='flex h-8 w-8 items-center justify-center rounded-lg text-lg transition-transform hover:scale-110 hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500'
								>
									{emoji.char}
								</button>
							))}
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
