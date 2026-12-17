import { REACTION_EMOJIS, countsOf, myReactionOf } from '~/utils/messages';
import type { Message } from '~/types';

interface Props {
	message: Message;
	me: string;
	compact?: boolean;
	onToggle: (messageId: string, emoji: string) => void;
}

/**
 * Reaction pills under a bubble: one pill per emoji with its count.
 * The pill of the current user's emoji is highlighted; clicking a pill
 * toggles that emoji (same emoji removes, another one switches).
 */
export const ReactionBar = ({ message, me, onToggle }: Props) => {
	const counts = message.reactionCounts && Object.keys(message.reactionCounts).length ? message.reactionCounts : countsOf(message.reactions);
	const entries = Object.entries(counts);
	if (!entries.length) return null;
	const mine = myReactionOf(message.reactions, me);
	return (
		<div className='mt-1.5 flex flex-wrap gap-1' role='group' aria-label='Reactions'>
			{entries.map(([emoji, count]) => {
				const selected = mine === emoji;
				return (
					<button
						key={emoji}
						type='button'
						aria-pressed={selected}
						aria-label={`${emoji} ${count}, ${selected ? 'your reaction, activate to remove' : 'activate to react with this emoji'}`}
						onClick={() => onToggle(message._id, emoji)}
						className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
							selected ? 'border-purple-400 bg-purple-100 font-semibold text-purple-800' : 'border-gray-200 bg-white/90 text-gray-700 hover:border-purple-200 hover:bg-purple-50'
						}`}
					>
						<span aria-hidden>{emoji}</span>
						<span className='tabular-nums'>{count}</span>
					</button>
				);
			})}
		</div>
	);
};

interface PickerProps {
	messageId: string;
	current: string | null;
	onSelect: (messageId: string, emoji: string) => void;
	onClose: () => void;
}

/** Small emoji picker popover used by the bubble's react button. */
export const ReactionPicker = ({ messageId, current, onSelect, onClose }: PickerProps) => (
	<div
		role='dialog'
		aria-label='Pick a reaction'
		className='absolute bottom-7 right-0 z-30 flex gap-0.5 rounded-full border border-gray-200 bg-white p-1 shadow-lg'
		onKeyDown={(e) => e.key === 'Escape' && onClose()}
	>
		{REACTION_EMOJIS.map((emoji) => (
			<button
				key={emoji}
				type='button'
				autoFocus={emoji === REACTION_EMOJIS[0]}
				aria-label={`React with ${emoji}`}
				aria-pressed={current === emoji}
				title={current === emoji ? `${emoji} (your reaction, click to remove)` : emoji}
				onClick={() => onSelect(messageId, emoji)}
				className={`rounded-full px-1.5 py-1 text-lg leading-none transition-transform hover:scale-125 ${current === emoji ? 'bg-purple-100 ring-1 ring-purple-300' : 'hover:bg-purple-50'}`}
			>
				{emoji}
			</button>
		))}
	</div>
);
