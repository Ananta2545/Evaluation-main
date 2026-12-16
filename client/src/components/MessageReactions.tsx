import { SmilePlus } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { cn } from '~/lib/utils';
import { REACTION_EMOJIS, type Reaction, type ReactionEmoji } from '~/types';
import { groupReactions } from '~/utils/reactions';

interface PickerProps {
	/** my current reaction on this message, if any */
	mine: ReactionEmoji | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onPick: (emoji: ReactionEmoji | null) => void;
	/** the side of the bubble the picker opens towards */
	align: 'start' | 'end';
}

/**
 * The smiley button next to a bubble (shown on hover or keyboard focus) and the row of emojis it opens.
 * On a phone it is opened by a long press on the bubble instead. Picking my current emoji again removes it.
 */
export const ReactionPicker = ({ mine, open, onOpenChange, onPick, align }: PickerProps) => (
	<DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
		<DropdownMenuTrigger asChild>
			<button
				type='button'
				aria-label='React to message'
				title='React'
				className={cn(
					'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-gray-400 transition-opacity hover:bg-purple-50 hover:text-purple-700 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 group-hover:opacity-100',
					open ? 'opacity-100' : 'opacity-0 [@media(hover:none)]:pointer-events-none'
				)}
			>
				<SmilePlus className='h-[18px] w-[18px]' />
			</button>
		</DropdownMenuTrigger>
		{/* z-[110]: on a phone the open chat is a fixed layer at z-[100] (ChatsPage), and the menu is portalled above it */}
		<DropdownMenuContent side='top' align={align} className='z-[110] flex gap-0.5 rounded-full border-gray-200 p-1 shadow-lg'>
			{REACTION_EMOJIS.map((emoji) => (
				<DropdownMenuItem
					key={emoji}
					aria-label={mine === emoji ? `Remove ${emoji}` : `React with ${emoji}`}
					onSelect={() => onPick(mine === emoji ? null : emoji)}
					className={cn('cursor-pointer justify-center rounded-full p-1.5 text-xl leading-none transition-transform hover:scale-125 focus:bg-purple-50', mine === emoji && 'bg-purple-100 focus:bg-purple-100')}
				>
					{emoji}
				</DropdownMenuItem>
			))}
		</DropdownMenuContent>
	</DropdownMenu>
);

interface BarProps {
	reactions?: Reaction[];
	me: string;
	partnerName: string;
	onPick: (emoji: ReactionEmoji | null) => void;
}

/** The reaction chips under a bubble: one per emoji with its count. Tapping my chip removes my reaction, another one switches to it. */
export const ReactionBar = ({ reactions, me, partnerName, onPick }: BarProps) => {
	const groups = groupReactions(reactions, me);
	if (!groups.length) return null;
	const nameOf = (id: string) => (id === me ? 'You' : partnerName);
	return (
		<div className='relative z-10 -mt-2 flex flex-wrap gap-1 px-2'>
			{groups.map(({ emoji, count, users, mine }) => (
				<button
					key={emoji}
					type='button'
					onClick={() => onPick(mine ? null : emoji)}
					title={`${users.map(nameOf).join(', ')}${mine ? ' (tap to remove)' : ''}`}
					aria-label={`${emoji} ${count}, from ${users.map(nameOf).join(' and ')}${mine ? '. Tap to remove yours' : ''}`}
					aria-pressed={mine}
					className={cn(
						'flex h-6 items-center gap-1 rounded-full border bg-white px-1.5 text-sm leading-none shadow-sm transition-colors hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300',
						mine ? 'border-purple-300 bg-purple-50' : 'border-gray-200'
					)}
				>
					<span>{emoji}</span>
					{count > 1 && <span className='text-[11px] font-medium text-gray-600'>{count}</span>}
				</button>
			))}
		</div>
	);
};
