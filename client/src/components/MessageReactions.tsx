import { Plus, SmilePlus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageReaction } from '~/types';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
const EXTRA_REACTIONS = ['🔥', '🎉', '👏', '💯', '😍', '🤩', '🥳', '🤔', '😅', '🤯', '🙌', '👌', '✨', '💪', '🤝', '🫡', '💔', '😡'] as const;

export interface GroupedReaction {
	emoji: string;
	count: number;
	users: string[];
	mine: boolean;
}

export const groupReactions = (reactions: MessageReaction[] = [], myId: string): GroupedReaction[] => {
	const byEmoji = new Map<string, GroupedReaction>();
	for (const r of reactions) {
		if (!r?.emoji) continue;
		const existing = byEmoji.get(r.emoji);
		const isMine = r.user === myId;
		if (existing) {
			existing.count += 1;
			existing.users.push(r.user);
			if (isMine) existing.mine = true;
		} else {
			byEmoji.set(r.emoji, { emoji: r.emoji, count: 1, users: [r.user], mine: isMine });
		}
	}
	return [...byEmoji.values()];
};

interface ReactionTriggerProps {
	messageId: string;
	open: boolean;
	onClick: (button: HTMLButtonElement) => void;
}

/** Subtle hover / keyboard trigger button placed next to a message bubble */
export const ReactionTrigger = ({ messageId, open, onClick }: ReactionTriggerProps) => (
	<button
		type='button'
		data-reaction-trigger={messageId}
		aria-label='React to message'
		aria-expanded={open}
		title='React'
		onClick={(e) => {
			e.stopPropagation();
			onClick(e.currentTarget);
		}}
		className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white/95 text-gray-500 shadow-sm transition-opacity hover:border-purple-300 hover:text-[#641368] focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 ${
			open ? 'opacity-100 border-purple-300 text-[#641368]' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
		}`}
	>
		<SmilePlus size={15} />
	</button>
);

interface ReactionPickerProps {
	messageId: string;
	myEmoji: string | null;
	alignRight: boolean;
	spaceAbove: number;
	spaceBelow: number;
	onSelect: (emoji: string) => void;
	onClose: () => void;
}

const EmojiOption = ({ emoji, active, onSelect }: { emoji: string; active: boolean; onSelect: (emoji: string) => void }) => (
	<button
		type='button'
		aria-label={`React with ${emoji}`}
		aria-pressed={active}
		onClick={() => onSelect(emoji)}
		className={`flex h-9 w-9 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 hover:bg-purple-50 active:scale-95 ${
			active ? 'bg-purple-100 ring-1 ring-purple-400' : ''
		}`}
	>
		{emoji}
	</button>
);

/** Floating quick-reaction bar (and optional expanded emoji grid) anchored to a bubble */
export const ReactionPicker = ({ messageId, myEmoji, alignRight, spaceAbove, spaceBelow, onSelect, onClose }: ReactionPickerProps) => {
	const [expanded, setExpanded] = useState(false);
	const pickerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as HTMLElement | null;
			if (!target) return;
			if (pickerRef.current?.contains(target)) return;
			if (target.closest(`[data-reaction-trigger="${messageId}"]`)) return;
			onClose();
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
	}, [messageId, onClose]);

	const neededHeight = expanded ? 210 : 64;
	const openBelow = spaceAbove < neededHeight && spaceBelow >= spaceAbove;

	return (
		<div
			ref={pickerRef}
			role='dialog'
			aria-label='Choose a reaction'
			onClick={(e) => e.stopPropagation()}
			onPointerDown={(e) => e.stopPropagation()}
			className={`absolute z-30 w-max max-w-[calc(100vw-2rem)] rounded-2xl border border-purple-200 bg-white/95 p-1.5 shadow-lg backdrop-blur-sm ${
				openBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
			} ${alignRight ? 'right-0' : 'left-0'}`}
		>
			<div className='flex items-center gap-0.5'>
				{QUICK_REACTIONS.map((emoji) => (
					<EmojiOption key={emoji} emoji={emoji} active={myEmoji === emoji} onSelect={onSelect} />
				))}
				<button
					type='button'
					aria-label={expanded ? 'Fewer reactions' : 'More reactions'}
					aria-expanded={expanded}
					onClick={() => setExpanded((v) => !v)}
					className='ml-0.5 flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-purple-50 hover:text-[#641368]'
				>
					{expanded ? <X size={16} /> : <Plus size={16} />}
				</button>
			</div>

			{expanded && (
				<div className='mt-1.5 grid grid-cols-6 gap-0.5 border-t border-purple-100 pt-1.5'>
					{EXTRA_REACTIONS.map((emoji) => (
						<EmojiOption key={emoji} emoji={emoji} active={myEmoji === emoji} onSelect={onSelect} />
					))}
				</div>
			)}
		</div>
	);
};

interface ReactionBarProps {
	reactions?: MessageReaction[];
	myId: string;
	partnerId?: string;
	partnerName?: string;
	alignRight: boolean;
	disabled?: boolean;
	onToggle: (emoji: string) => void;
}

/** Displays grouped emoji reaction chips with counts below a message bubble */
export const ReactionBar = ({ reactions, myId, partnerId, partnerName, alignRight, disabled, onToggle }: ReactionBarProps) => {
	const grouped = useMemo(() => groupReactions(reactions, myId), [reactions, myId]);
	if (!grouped.length) return null;

	const nameOf = (userId: string) => (userId === myId ? 'You' : userId === partnerId ? partnerName || 'Partner' : 'User');

	return (
		<div className={`relative z-10 -mt-2 flex flex-wrap gap-1 px-1 ${alignRight ? 'justify-end' : 'justify-start'}`}>
			{grouped.map((g) => {
				const who = g.users.map(nameOf).join(', ');
				return (
					<button
						key={g.emoji}
						type='button'
						disabled={disabled}
						aria-pressed={g.mine}
						aria-label={`${g.emoji} ${g.count}${g.mine ? ', you reacted, tap to remove' : ''}`}
						title={`${who} reacted with ${g.emoji}${g.mine ? ' (click to remove)' : ''}`}
						onClick={() => onToggle(g.emoji)}
						className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors disabled:cursor-default ${
							g.mine
								? 'border-purple-400 bg-purple-100 font-semibold text-[#641368] hover:bg-purple-200/70'
								: 'border-gray-200 bg-white text-gray-700 hover:border-purple-200 hover:bg-purple-50/60'
						}`}
					>
						<span className='leading-none'>{g.emoji}</span>
						<span className='tabular-nums leading-none'>{g.count}</span>
					</button>
				);
			})}
		</div>
	);
};
