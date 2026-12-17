import { useState, type ReactNode } from 'react';
import { cn } from '~/lib/utils';
import type { Reaction } from '~/types';
import { groupReactions } from '~/utils/reactions';
import { ReactionPicker } from './ReactionPicker';
import { useLongPress } from './useLongPress';

interface ReactableMessageProps {
	children: ReactNode;
	reactions?: Reaction[];
	me: string;
	mine: boolean;
	/** false while the message is not saved on the server yet */
	enabled: boolean;
	onReact: (emoji: string | null) => void;
}

/** A bubble that can be reacted to (hover button or long press), with the reaction counts under it */
export const ReactableMessage = ({ children, reactions = [], me, mine, enabled, onReact }: ReactableMessageProps) => {
	const [open, setOpen] = useState(false);
	const longPress = useLongPress(() => {
		if (!enabled) return;
		navigator.vibrate?.(10);
		setOpen(true);
	});
	const current = reactions.find((r) => r.user === me)?.emoji;

	return (
		<div className={cn('group flex min-w-0 max-w-[85%] flex-col lg:max-w-2xl', mine ? 'items-end' : 'items-start')}>
			<div className='relative max-w-full'>
				<div {...longPress} className='[@media(hover:none)]:select-none [@media(hover:none)]:[-webkit-touch-callout:none]'>
					{children}
				</div>
				{enabled && <ReactionPicker open={open} onOpenChange={setOpen} current={current} mine={mine} onPick={onReact} />}
			</div>
			{reactions.length > 0 && (
				<div className={cn('relative z-[1] -mt-1.5 flex flex-wrap gap-1 px-2', mine && 'justify-end')}>
					{groupReactions(reactions, me).map(({ emoji, count, mine: chosen }) => (
						<button
							// a new key when the count changes replays the pop
							key={`${emoji}-${count}`}
							type='button'
							aria-pressed={chosen}
							aria-label={`${emoji} ${count}. ${chosen ? 'Remove your reaction' : 'React with this too'}`}
							onClick={() => onReact(chosen ? null : emoji)}
							className={cn(
								'flex h-7 animate-reaction-pop items-center gap-1 rounded-full border px-2 text-sm shadow-sm transition-colors motion-reduce:animate-none',
								chosen ? 'border-[#641368]/40 bg-[#FFE1FE] text-[#641368]' : 'border-gray-200 bg-white text-gray-600 hover:bg-purple-50'
							)}
						>
							<span>{emoji}</span>
							<span className='text-xs tabular-nums'>{count}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
};
