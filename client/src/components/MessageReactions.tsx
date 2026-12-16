import { SmilePlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import type { MessageReaction } from '~/types';

// Keep in sync with server/src/utils/reactions.js
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

const REACTION_LABELS: Record<ReactionEmoji, string> = {
	'👍': 'thumbs up',
	'❤️': 'heart',
	'😂': 'laughing',
	'😮': 'surprised',
	'😢': 'sad',
	'🙏': 'prayer',
};

const LONG_PRESS_MS = 450;
const MOVE_CANCEL_PX = 10;

interface MessageReactionsProps {
	reactions?: MessageReaction[];
	/** the logged-in user, whose own reaction is highlighted and toggled off on a second tap */
	myUserId: string;
	/** true when the bubble is on the right (sent by me), which decides where the trigger and picker sit */
	mine: boolean;
	/** false while a message is still sending or failed: the server does not have it yet */
	canReact: boolean;
	onReact: (emoji: string | null) => void;
	/** the message bubble itself */
	children: ReactNode;
}

/**
 * Wraps one message bubble: hover (or long-press on touch) -> emoji picker, grouped reaction counts under the bubble.
 * The picker is the shared Radix dropdown, so it is keyboard accessible, closes on Escape/outside click and flips
 * near the edges of the screen.
 */
const MessageReactions = ({ reactions = [], myUserId, mine, canReact, onReact, children }: MessageReactionsProps) => {
	const [open, setOpen] = useState(false);
	const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pressStart = useRef<{ x: number; y: number } | null>(null);
	const suppressClick = useRef(false);
	const pointerType = useRef('mouse');

	const clearPress = () => {
		if (pressTimer.current) clearTimeout(pressTimer.current);
		pressTimer.current = null;
		pressStart.current = null;
	};

	useEffect(() => clearPress, []);

	const grouped = useMemo(
		() =>
			REACTION_EMOJIS.map((emoji) => {
				const users = new Set((reactions || []).filter((r) => r.emoji === emoji).map((r) => r.user));
				return { emoji, count: users.size, mine: users.has(myUserId) };
			}).filter((r) => r.count > 0),
		[reactions, myUserId]
	);
	const myReaction = (reactions || []).find((r) => r.user === myUserId)?.emoji ?? null;

	const startPress = (e: PointerEvent<HTMLDivElement>) => {
		pointerType.current = e.pointerType || 'mouse';
		// Mouse users get the hover button; long-press is for touch/pen and must not stop text selection or clicks
		if (!canReact || e.pointerType === 'mouse' || !e.isPrimary) return;
		// Taps on links and media controls keep working; only a press on the bubble itself reacts
		if ((e.target as HTMLElement).closest('audio, video, a, button')) return;
		clearPress();
		pressStart.current = { x: e.clientX, y: e.clientY };
		pressTimer.current = setTimeout(() => {
			clearPress();
			suppressClick.current = true;
			setOpen(true);
		}, LONG_PRESS_MS);
	};

	const movePress = (e: PointerEvent<HTMLDivElement>) => {
		const start = pressStart.current;
		if (!start) return;
		if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_CANCEL_PX) clearPress();
	};

	const endPress = () => {
		const hadLongPressed = suppressClick.current;
		clearPress();
		// Let the click that follows this pointerup be swallowed, then forget about the long-press
		if (hadLongPressed) setTimeout(() => (suppressClick.current = false), 0);
	};

	const swallowClickAfterLongPress = (e: MouseEvent<HTMLDivElement>) => {
		if (!suppressClick.current) return;
		e.preventDefault();
		e.stopPropagation();
		suppressClick.current = false;
	};

	const triggerVisibility = open ? 'opacity-100' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100';

	return (
		<div className={`flex max-w-[85%] items-start gap-1 lg:max-w-2xl ${mine ? 'flex-row' : 'flex-row-reverse'}`}>
			{canReact && (
				<DropdownMenu open={open} onOpenChange={setOpen}>
					<DropdownMenuTrigger asChild>
						<button
							type='button'
							aria-label='React to message'
							title='React to message'
							className={`mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-purple-200 bg-white text-[#641368] shadow-sm transition hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${triggerVisibility}`}
						>
							<SmilePlus size={15} />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						side='bottom'
						align={mine ? 'start' : 'end'}
						sideOffset={6}
						className='grid w-auto min-w-0 grid-cols-3 gap-1 rounded-2xl border-purple-100 bg-white p-1.5 shadow-lg'
					>
						{REACTION_EMOJIS.map((emoji: ReactionEmoji) => {
							const active = myReaction === emoji;
							return (
								<DropdownMenuItem
									key={emoji}
									aria-label={`${active ? 'Remove' : 'React with'} ${REACTION_LABELS[emoji]}`}
									onSelect={() => onReact(active ? null : emoji)}
									className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl p-0 text-xl leading-none focus:bg-purple-50 focus:text-purple-900 ${
										active ? 'bg-purple-100 ring-2 ring-inset ring-purple-400' : ''
									}`}
								>
									<span aria-hidden>{emoji}</span>
								</DropdownMenuItem>
							);
						})}
					</DropdownMenuContent>
				</DropdownMenu>
			)}

			<div className={`flex min-w-0 flex-col ${mine ? 'items-end' : 'items-start'}`}>
				<div
					className='max-w-full'
					onPointerDown={startPress}
					onPointerMove={movePress}
					onPointerUp={endPress}
					onPointerCancel={endPress}
					onPointerLeave={endPress}
					onClickCapture={swallowClickAfterLongPress}
					onContextMenu={(e) => {
						if (pointerType.current !== 'mouse') e.preventDefault();
					}}
				>
					{children}
				</div>

				{grouped.length > 0 && (
					<div className={`mt-1 flex max-w-full flex-wrap gap-1 ${mine ? 'justify-end' : 'justify-start'}`} role='group' aria-label='Message reactions'>
						{grouped.map(({ emoji, count, mine: isMine }) => (
							<button
								key={emoji}
								type='button'
								aria-pressed={isMine}
								aria-label={`${emoji} ${count} reaction${count === 1 ? '' : 's'}${isMine ? ', remove your reaction' : ', add your reaction'}`}
								title={isMine ? 'Remove your reaction' : 'Add this reaction'}
								onClick={() => onReact(isMine ? null : emoji)}
								className={`flex h-6 items-center gap-1 rounded-full border px-2 text-xs shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
									isMine ? 'border-purple-300 bg-purple-100 text-[#4a0e4e]' : 'border-gray-200 bg-white text-gray-700 hover:bg-purple-50'
								}`}
							>
								<span aria-hidden>{emoji}</span>
								<span className='font-medium tabular-nums'>{count}</span>
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
};

export default MessageReactions;
