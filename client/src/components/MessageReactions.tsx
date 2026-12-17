import { SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import type { Message } from '~/types';

const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface Props {
	message: Message;
	me: string;
	onReact: (messageId: string, emoji: string | null) => void;
	children: ReactNode;
}

export const MessageReactions = ({ message, me, onReact, children }: Props) => {
	const [open, setOpen] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>();
	const start = useRef({ x: 0, y: 0 });
	const cancelPress = () => clearTimeout(timer.current);
	useEffect(() => () => clearTimeout(timer.current), []);

	const mine = message.sender === me;
	const saved = message.status !== 'sending' && message.status !== 'failed';
	const reactions = message.reactions ?? [];
	const selected = reactions.find((r) => r.user === me)?.emoji;
	const choose = (emoji: string) => onReact(message._id, selected === emoji ? null : emoji);

	return (
		<div className='group relative min-w-0 max-w-[85%] lg:max-w-2xl'>
			<div
				onPointerDown={(event) => {
					if (!saved || event.pointerType === 'mouse' || !event.isPrimary) return;
					if ((event.target as Element).closest('a,button,video,audio,input')) return;
					cancelPress();
					start.current = { x: event.clientX, y: event.clientY };
					timer.current = setTimeout(() => setOpen(true), 450);
				}}
				onPointerMove={(event) => {
					if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) cancelPress();
				}}
				onPointerCancel={cancelPress}
				onPointerUp={cancelPress}
				onContextMenu={(event) => {
					if (open) event.preventDefault();
				}}
			>
				{children}
			</div>
			{saved && (
				<DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
					<DropdownMenuTrigger
						aria-label='React to message'
						className={`absolute top-2 grid size-8 place-items-center rounded-full bg-white text-gray-500 shadow-sm transition hover:text-[#641368] focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 ${mine ? 'right-full mr-1' : 'left-full ml-1'}`}
					>
						<SmilePlus size={18} />
					</DropdownMenuTrigger>
					<DropdownMenuContent side='top' collisionPadding={8} className='z-[110] flex rounded-full bg-white p-1'>
						{emojis.map((emoji) => (
							<DropdownMenuItem
								key={emoji}
								aria-label={selected === emoji ? `Remove ${emoji}` : `React with ${emoji}`}
								onSelect={() => choose(emoji)}
								className={`size-10 cursor-pointer justify-center rounded-full text-xl transition-transform focus:scale-110 focus:bg-purple-100 ${selected === emoji ? 'bg-purple-100' : ''}`}
							>
								{emoji}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			)}
			{reactions.length > 0 && (
				<div className={`relative -mt-1 flex gap-1 px-1 ${mine ? 'justify-end' : ''}`}>
					{emojis.map((emoji) => {
						const count = reactions.filter((r) => r.emoji === emoji).length;
						if (!count) return null;
						return (
							<button
								type='button'
								key={emoji}
								aria-pressed={selected === emoji}
								aria-label={`${emoji}, ${count}. ${selected === emoji ? 'Remove reaction' : 'React'}`}
								onClick={() => choose(emoji)}
								className='flex items-center gap-1 rounded-full border bg-white px-2 py-1 text-xs font-medium shadow-sm aria-pressed:border-purple-400 aria-pressed:bg-purple-50 aria-pressed:text-purple-900'
							>
								<span className='text-sm'>{emoji}</span> {count}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
};
