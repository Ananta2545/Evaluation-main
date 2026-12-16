import { useState } from 'react';
import { MdDelete, MdDeleteForever, MdMoreVert } from 'react-icons/md';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import type { DeleteScope, Message } from '~/types';
import { canDeleteForEveryone } from '~/utils/messages';

const itemClass = 'cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800';

interface MessageMenuProps {
	message: Message;
	mine: boolean;
	onDelete: (scope: DeleteScope) => void;
}

/** The "⋮" next to a message. With a mouse it appears on hover; touch screens have no hover, so there it is always visible. */
export const MessageMenu = ({ message, mine, onDelete }: MessageMenuProps) => {
	// Worked out when the menu opens: "for everyone" is only offered for a limited time after sending
	const [forEveryone, setForEveryone] = useState(false);

	return (
		<DropdownMenu onOpenChange={(open) => open && setForEveryone(mine && canDeleteForEveryone(message))}>
			<DropdownMenuTrigger asChild>
				<Button
					variant='ghost'
					size='icon'
					type='button'
					aria-label='Message options'
					className='h-8 w-8 shrink-0 self-center rounded-full text-gray-400 transition-opacity hover:text-gray-600 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0'
				>
					<MdMoreVert />
				</Button>
			</DropdownMenuTrigger>
			{/* On a phone the open chat is a z-[100] layer: the menu has to be above it */}
			<DropdownMenuContent align={mine ? 'end' : 'start'} className='z-[150] w-52 rounded-xl border-gray-200 p-1.5 shadow-lg'>
				<DropdownMenuItem onSelect={() => onDelete('me')} className={itemClass}>
					<MdDelete size={18} className='text-purple-600' />
					Delete for me
				</DropdownMenuItem>
				{forEveryone && (
					<DropdownMenuItem onSelect={() => onDelete('everyone')} className={itemClass}>
						<MdDeleteForever size={18} className='text-purple-600' />
						Delete for everyone
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
};
