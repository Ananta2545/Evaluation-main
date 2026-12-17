import { SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import type { Message } from '~/types';

const emojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface Props {
	message: Message;
	me: string;
	onReact: (id: string, emoji: string | null) => void;
	className: string;
	children: ReactNode;
}

export default function MessageReactions({ message, me, onReact, className, children }: Props) {
	const [open, setOpen] = useState(false);
	const timer = useRef<number>();
	const start = useRef({ x: 0, y: 0 });
	const cancelHold = () => window.clearTimeout(timer.current);
	useEffect(() => cancelHold, []);

	const enabled = !!me && message.status !== 'sending' && message.status !== 'failed';
	const own = message.sender === me;
	const selected = message.reactions?.[me];
	const values = Object.values(message.reactions ?? {});
	const choose = (emoji: string) => onReact(message._id, selected === emoji ? null : emoji);

	return (
		<div className='group relative max-w-[85%] lg:max-w-2xl'>
			<div
				className={className}
				onPointerDown={(event) => {
					if (!enabled || event.pointerType !== 'touch' || !event.isPrimary) return;
					if ((event.target as HTMLElement).closest('button, a, audio, video, input')) return;
					cancelHold();
					start.current = { x: event.clientX, y: event.clientY };
					timer.current = window.setTimeout(() => setOpen(true), 450);
				}}
				onPointerMove={(event) => {
					if (Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10) cancelHold();
				}}
				onPointerCancel={cancelHold}
				onPointerUp={cancelHold}
				onPointerLeave={cancelHold}
			>
				{children}
			</div>
			{enabled && (
				<DropdownMenu open={open} onOpenChange={setOpen}>
					<DropdownMenuTrigger
						aria-label='React to message'
						className={`absolute top-1 flex h-8 w-8 items-center justify-center rounded-full text-gray-500 hover:bg-purple-50 hover:text-purple-900 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:data-[state=open]:opacity-100 ${own ? 'right-full' : 'left-full'}`}
					>
						<SmilePlus size={18} />
					</DropdownMenuTrigger>
					<DropdownMenuContent side='top' collisionPadding={8} className='flex flex-wrap rounded-3xl bg-white p-1 shadow-lg'>
						{emojis.map((emoji) => (
							<DropdownMenuItem
								key={emoji}
								aria-label={selected === emoji ? `Remove ${emoji}` : `React with ${emoji}`}
								onSelect={() => choose(emoji)}
								className={`cursor-pointer rounded-full p-2 text-xl focus:bg-purple-100 ${selected === emoji ? 'bg-purple-100' : ''}`}
							>
								{emoji}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			)}
			{values.length > 0 && (
				<div className={`relative -mt-1 flex flex-wrap gap-1 px-1 ${own ? 'justify-end' : ''}`}>
					{emojis.map((emoji) => {
						const count = values.filter((value) => value === emoji).length;
						if (!count) return null;
						return (
							<button
								key={emoji}
								type='button'
								aria-pressed={selected === emoji}
								onClick={() => choose(emoji)}
								className='rounded-full border bg-white px-2 py-1 text-xs shadow-sm aria-pressed:border-purple-400 aria-pressed:bg-purple-50'
							>
								{emoji} {count}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
}
