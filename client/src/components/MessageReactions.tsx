import { useEffect, useMemo, useRef } from 'react';
import type { Reaction } from '~/types';

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface ReactionPickerProps {
	isMine: boolean;
	myEmoji?: string;
	onSelect: (emoji: string) => void;
	onClose: () => void;
}

/** Floating emoji bar shown on hover-button click or mobile long-press */
export const ReactionPicker = ({ isMine, myEmoji, onSelect, onClose }: ReactionPickerProps) => {
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			if (ref.current && !ref.current.contains(e.target as Node)) onClose();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [onClose]);

	return (
		<div
			ref={ref}
			role='toolbar'
			aria-label='React to message'
			className={`absolute -top-11 z-30 flex items-center gap-0.5 rounded-full border border-purple-200 bg-white px-1.5 py-1 shadow-lg ${
				isMine ? 'right-0' : 'left-0'
			}`}
		>
			{REACTION_EMOJIS.map((emoji) => {
				const active = myEmoji === emoji;
				return (
					<button
						key={emoji}
						type='button'
						aria-label={`React with ${emoji}`}
						aria-pressed={active}
						onClick={() => {
							onSelect(emoji);
							onClose();
						}}
						className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 focus:outline-none focus:ring-2 focus:ring-purple-400 ${
							active ? 'bg-purple-100 ring-1 ring-purple-400' : 'hover:bg-purple-50'
						}`}
					>
						{emoji}
					</button>
				);
			})}
		</div>
	);
};

interface ReactionPillsProps {
	reactions?: Reaction[];
	myUserId: string;
	isMine: boolean;
	onToggle: (emoji: string) => void;
}

/** Compact reaction pills rendered under a message bubble, grouped by emoji with counts */
export const ReactionPills = ({ reactions, myUserId, isMine, onToggle }: ReactionPillsProps) => {
	const groups = useMemo(() => {
		if (!reactions?.length) return [];
		const map = new Map<string, { emoji: string; count: number; reactedByMe: boolean }>();
		for (const r of reactions) {
			const prev = map.get(r.emoji);
			const mine = r.user === myUserId;
			if (prev) {
				prev.count += 1;
				if (mine) prev.reactedByMe = true;
			} else {
				map.set(r.emoji, { emoji: r.emoji, count: 1, reactedByMe: mine });
			}
		}
		return [...map.values()];
	}, [reactions, myUserId]);

	if (!groups.length) return null;

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${isMine ? 'justify-end' : 'justify-start'}`}>
			{groups.map(({ emoji, count, reactedByMe }) => (
				<button
					key={emoji}
					type='button'
					aria-label={`${emoji} ${count}${reactedByMe ? ', you reacted, tap to remove' : ', tap to react'}`}
					aria-pressed={reactedByMe}
					onClick={() => onToggle(emoji)}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-xs transition-colors ${
						reactedByMe
							? 'border-purple-400 bg-purple-100 font-medium text-purple-900 hover:bg-purple-200/70'
							: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-100'
					}`}
				>
					<span>{emoji}</span>
					<span className='tabular-nums'>{count}</span>
				</button>
			))}
		</div>
	);
};
