import { useEffect, useRef, useState } from 'react';
import { SmilePlus } from 'lucide-react';
import type { Reaction } from '~/types';

const QUICK_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

interface ReactionPickerButtonProps {
	isUserMessage: boolean;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	onReact: (emoji: string) => void;
}

export const ReactionPickerButton = ({ isUserMessage, open: controlledOpen, onOpenChange, onReact }: ReactionPickerButtonProps) => {
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const isControlled = controlledOpen !== undefined;
	const open = isControlled ? controlledOpen : uncontrolledOpen;
	const setOpen = (next: boolean) => {
		if (!isControlled) setUncontrolledOpen(next);
		onOpenChange?.(next);
	};

	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		const onOutside = (e: MouseEvent | TouchEvent) => {
			if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
				setOpen(false);
			}
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setOpen(false);
		};
		document.addEventListener('mousedown', onOutside);
		document.addEventListener('touchstart', onOutside);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('mousedown', onOutside);
			document.removeEventListener('touchstart', onOutside);
			document.removeEventListener('keydown', onKey);
		};
	}, [open]);

	return (
		<div ref={containerRef} className={`relative flex items-center ${isUserMessage ? 'order-first mr-1.5' : 'order-last ml-1.5'}`}>
			<button
				type='button'
				aria-label='Add reaction'
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className={`rounded-full p-1 text-gray-400 transition hover:bg-gray-100 hover:text-[#641368] focus:opacity-100 ${
					open ? 'opacity-100 text-[#641368]' : 'opacity-60 sm:opacity-0 sm:group-hover:opacity-100'
				}`}
			>
				<SmilePlus className='h-4 w-4' />
			</button>
			{open && (
				<div
					role='toolbar'
					aria-label='Emoji reactions'
					className={`absolute bottom-full z-20 mb-1 flex max-w-[calc(100vw-2rem)] items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-1 shadow-md ${
						isUserMessage ? 'right-0' : 'left-0'
					}`}
				>
					{QUICK_EMOJIS.map((emoji) => (
						<button
							key={emoji}
							type='button'
							onClick={() => {
								onReact(emoji);
								setOpen(false);
							}}
							className='rounded-full p-1 text-base leading-none transition hover:scale-125 hover:bg-purple-50'
						>
							{emoji}
						</button>
					))}
				</div>
			)}
		</div>
	);
};

interface ReactionPillsProps {
	reactions?: Reaction[];
	currentUserId?: string;
	isUserMessage: boolean;
	onReact: (emoji: string) => void;
}

export const ReactionPills = ({ reactions, currentUserId, isUserMessage, onReact }: ReactionPillsProps) => {
	if (!reactions?.length) return null;

	const grouped = reactions.reduce<Record<string, { count: number; mine: boolean }>>((acc, r) => {
		const entry = acc[r.emoji] || { count: 0, mine: false };
		entry.count += 1;
		if (r.user === currentUserId) entry.mine = true;
		acc[r.emoji] = entry;
		return acc;
	}, {});

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${isUserMessage ? 'justify-end' : 'justify-start'}`}>
			{Object.entries(grouped).map(([emoji, { count, mine }]) => (
				<button
					key={emoji}
					type='button'
					onClick={() => onReact(emoji)}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition ${
						mine ? 'border-[#641368]/40 bg-[#FFE1FE] text-[#641368]' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
					}`}
				>
					<span>{emoji}</span>
					{count > 1 && <span className='font-medium'>{count}</span>}
				</button>
			))}
		</div>
	);
};
