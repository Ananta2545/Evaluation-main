import { Plus, SmilePlus } from 'lucide-react';
import { useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { cn } from '~/lib/utils';
import { EMOJI_CATEGORIES, QUICK_EMOJIS } from './emojis';

interface ReactionPickerProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	current?: string;
	/** true for my own messages, which sit on the right */
	mine: boolean;
	onPick: (emoji: string | null) => void;
}

const itemClass = 'h-9 w-9 cursor-pointer justify-center rounded-full p-0 text-xl transition-transform duration-150 focus:scale-125 focus:bg-purple-50 motion-reduce:transform-none';

/** The smiley button beside a bubble and the emoji panel it opens. Picking my current emoji removes it. */
export const ReactionPicker = ({ open, onOpenChange, current, mine, onPick }: ReactionPickerProps) => {
	const [expanded, setExpanded] = useState(false);

	const option = (emoji: string) => (
		<DropdownMenuItem
			key={emoji}
			aria-label={emoji === current ? `Remove ${emoji} reaction` : `React with ${emoji}`}
			onSelect={() => onPick(emoji === current ? null : emoji)}
			className={cn(itemClass, emoji === current && 'bg-[#FFE1FE] ring-1 ring-[#641368]/40')}
		>
			{emoji}
		</DropdownMenuItem>
	);

	return (
		<DropdownMenu
			modal={false}
			open={open}
			onOpenChange={(next) => {
				onOpenChange(next);
				if (!next) setExpanded(false);
			}}
		>
			<DropdownMenuTrigger
				aria-label='Add reaction'
				className={cn(
					'absolute top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-purple-100 bg-white text-gray-500 opacity-0 shadow-sm transition-opacity hover:text-[#641368] focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:pointer-events-none [@media(hover:none)]:!opacity-0',
					mine ? 'right-full mr-3' : 'left-full ml-3'
				)}
			>
				<SmilePlus size={16} />
			</DropdownMenuTrigger>
			{/* z above the full-screen conversation on phones (z-100) */}
			<DropdownMenuContent
				side='top'
				align={mine ? 'end' : 'start'}
				collisionPadding={8}
				className='z-[150] max-h-[min(19rem,60dvh)] w-[266px] overflow-y-auto rounded-3xl border-purple-100 bg-white p-1.5 shadow-xl'
			>
				<div className='grid grid-cols-7'>
					{QUICK_EMOJIS.map(option)}
					<DropdownMenuItem
						aria-label='More emojis'
						aria-expanded={expanded}
						onSelect={(e) => {
							e.preventDefault(); // keep the panel open
							setExpanded((v) => !v);
						}}
						className={cn(itemClass, 'bg-gray-100 text-gray-600')}
					>
						<Plus className={cn('transition-transform', expanded && 'rotate-45')} />
					</DropdownMenuItem>
				</div>
				{expanded &&
					EMOJI_CATEGORIES.map(({ name, emojis }) => (
						<div key={name} role='group' aria-label={name}>
							<p className='px-2 pb-1 pt-2 text-xs text-gray-500'>{name}</p>
							<div className='grid grid-cols-7'>{emojis.map(option)}</div>
						</div>
					))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
