import type { Reaction } from '~/types';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface ReactionPickerProps {
	myEmoji?: string;
	align: 'left' | 'right';
	onSelect: (emoji: string) => void;
}

/** Floating quick-reaction bar shown above a message bubble on hover-button click or touch long-press */
export const ReactionPicker = ({ myEmoji, align, onSelect }: ReactionPickerProps) => (
	<div
		role='toolbar'
		aria-label='React to message'
		onClick={(e) => e.stopPropagation()}
		className={`absolute -top-11 z-20 flex items-center gap-0.5 rounded-full border border-purple-200 bg-white px-1.5 py-1 shadow-lg ${
			align === 'right' ? 'right-0' : 'left-0'
		}`}
	>
		{QUICK_REACTIONS.map((emoji) => {
			const selected = myEmoji === emoji;
			return (
				<button
					key={emoji}
					type='button'
					aria-label={`React with ${emoji}`}
					aria-pressed={selected}
					onClick={() => onSelect(emoji)}
					className={`flex h-7 w-7 items-center justify-center rounded-full text-base transition-transform hover:scale-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 ${
						selected ? 'bg-purple-100 ring-1 ring-purple-400' : 'hover:bg-purple-50'
					}`}
				>
					{emoji}
				</button>
			);
		})}
	</div>
);

interface ReactionPillsProps {
	reactions?: Reaction[];
	myUserId?: string;
	align: 'left' | 'right';
	onToggle: (emoji: string) => void;
}

/** Grouped reaction badges displayed under a message bubble */
export const ReactionPills = ({ reactions, myUserId, align, onToggle }: ReactionPillsProps) => {
	if (!reactions?.length) return null;

	const grouped = new Map<string, { count: number; reactedByMe: boolean }>();
	for (const r of reactions) {
		const prev = grouped.get(r.emoji) ?? { count: 0, reactedByMe: false };
		grouped.set(r.emoji, {
			count: prev.count + 1,
			reactedByMe: prev.reactedByMe || (!!myUserId && r.user === myUserId),
		});
	}

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
			{[...grouped.entries()].map(([emoji, { count, reactedByMe }]) => (
				<button
					key={emoji}
					type='button'
					aria-label={`${emoji} ${count} reaction${count > 1 ? 's' : ''}${reactedByMe ? ', you reacted' : ''}`}
					aria-pressed={reactedByMe}
					onClick={() => onToggle(emoji)}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
						reactedByMe
							? 'border-[#641368]/40 bg-[#FFE1FE] font-semibold text-[#641368]'
							: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
					}`}
				>
					<span>{emoji}</span>
					<span className='tabular-nums text-[11px]'>{count}</span>
				</button>
			))}
		</div>
	);
};
