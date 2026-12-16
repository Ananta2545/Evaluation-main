import { SmilePlus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { Reaction } from '~/types';
import { REACTION_EMOJIS, getMyReaction, summarizeReactions } from '~/utils/reactions';

interface ReactionButtonProps {
	open: boolean;
	onToggleOpen: () => void;
}

/** Hover/focus trigger button placed beside a message bubble. */
export const ReactionTriggerButton = ({ open, onToggleOpen }: ReactionButtonProps) => (
	<button
		type='button'
		aria-label='React to message'
		aria-expanded={open}
		aria-haspopup='menu'
		title='React'
		onClick={(e) => {
			e.stopPropagation();
			onToggleOpen();
		}}
		className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm transition-opacity hover:border-purple-200 hover:bg-purple-50 hover:text-[#641368] focus:opacity-100 focus:outline-none focus:ring-2 focus:ring-purple-300 ${
			open ? 'opacity-100 border-purple-200 text-[#641368]' : 'opacity-0 group-hover/msg:opacity-100 group-focus-within/msg:opacity-100'
		}`}
	>
		<SmilePlus size={15} />
	</button>
);

interface ReactionMenuProps {
	isOwnMessage: boolean;
	openBelow?: boolean;
	myReaction: string | null;
	onClose: () => void;
	onSelect: (emoji: string | null) => void;
}

/** Floating quick-emoji bar anchored to the message bubble row so it never clips off-screen on mobile. */
export const ReactionMenu = ({ isOwnMessage, openBelow = false, myReaction, onClose, onSelect }: ReactionMenuProps) => {
	const menuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as HTMLElement | null;
			if (menuRef.current?.contains(target)) return;
			if (target?.closest?.('[aria-label="React to message"]')) return;
			onClose();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				onClose();
			} else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
				const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
				if (!buttons.length) return;
				const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
				const step = e.key === 'ArrowRight' ? 1 : -1;
				const next = idx === -1 ? (step > 0 ? 0 : buttons.length - 1) : (idx + step + buttons.length) % buttons.length;
				e.preventDefault();
				buttons[next]?.focus();
			}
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
			ref={menuRef}
			role='menu'
			aria-label='Choose a reaction'
			className={`absolute z-30 flex items-center gap-0.5 rounded-full border border-purple-100 bg-white p-1 shadow-lg ${
				openBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
			} ${isOwnMessage ? 'right-0' : 'left-0'}`}
		>
			{REACTION_EMOJIS.map((emoji) => {
				const active = myReaction === emoji;
				return (
					<button
						key={emoji}
						type='button'
						role='menuitemradio'
						aria-checked={active}
						aria-label={active ? `Remove ${emoji} reaction` : `React with ${emoji}`}
						onClick={() => {
							onSelect(active ? null : emoji);
							onClose();
						}}
						className={`flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-transform hover:scale-110 focus:outline-none focus:ring-2 focus:ring-purple-300 ${
							active ? 'bg-purple-100 ring-1 ring-[#641368]/40' : 'hover:bg-gray-100'
						}`}
					>
						{emoji}
					</button>
				);
			})}
		</div>
	);
};

interface ReactionBadgesProps {
	reactions?: Reaction[];
	myUserId: string;
	isOwnMessage: boolean;
	disabled?: boolean;
	onToggle: (nextEmoji: string | null) => void;
}

/** Grouped emoji reaction pills rendered beneath a message bubble with counts and active-user highlight. */
export const ReactionBadges = ({ reactions, myUserId, isOwnMessage, disabled, onToggle }: ReactionBadgesProps) => {
	const groups = summarizeReactions(reactions, myUserId);
	if (!groups.length) return null;
	const myReaction = getMyReaction(reactions, myUserId);

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${isOwnMessage ? 'justify-end' : 'justify-start'}`} aria-label='Message reactions'>
			{groups.map((group) => (
				<button
					key={group.emoji}
					type='button'
					disabled={disabled}
					aria-pressed={group.reactedByMe}
					aria-label={
						group.reactedByMe
							? `${group.emoji} ${group.count}. Tap to remove your reaction`
							: `${group.emoji} ${group.count}. Tap to react with ${group.emoji}`
					}
					onClick={() => onToggle(myReaction === group.emoji ? null : group.emoji)}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-purple-300 disabled:cursor-default disabled:opacity-70 ${
						group.reactedByMe
							? 'border-[#641368]/40 bg-purple-50 text-[#641368] hover:bg-purple-100'
							: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
					}`}
				>
					<span className='leading-none'>{group.emoji}</span>
					<span className='tabular-nums text-[11px] leading-none'>{group.count}</span>
				</button>
			))}
		</div>
	);
};
