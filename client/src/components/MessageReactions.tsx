
import { SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { REACTION_EMOJIS } from '~/types';
import type { Message, ReactionEmoji } from '~/types';

interface Props {
	message: Message;
	currentUserId: string;
	isOwnMessage: boolean;
	onReact: (messageId: string, emoji: ReactionEmoji | null) => Promise<void>;
	children: ReactNode;
}

export const MessageReactions = ({
	message,
	currentUserId,
	isOwnMessage,
	onReact,
	children,
}: Props) => {
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const containerRef = useRef<HTMLDivElement>(null);
	const pressTimer = useRef<ReturnType<typeof setTimeout>>();
	const pressStart = useRef({ x: 0, y: 0 });

	const reactions = message.reactions ?? [];
	const myReaction = reactions.find((r) => r.user === currentUserId)?.emoji;

	const disabled =
		!currentUserId ||
		message.status === 'sending' ||
		message.status === 'failed';

	const counts = REACTION_EMOJIS.map((emoji) => ({
		emoji,
		count: reactions.filter((r) => r.emoji === emoji).length,
	})).filter((r) => r.count > 0);

	const cancelPress = () => clearTimeout(pressTimer.current);

	useEffect(() => {
		return () => clearTimeout(pressTimer.current);
	}, []);

	useEffect(() => {
		if (!open) return;

		const handleOutside = (event: PointerEvent) => {
			if (!containerRef.current?.contains(event.target as Node)) {
				setOpen(false);
			}
		};

		const handleEscape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') setOpen(false);
		};

		document.addEventListener('pointerdown', handleOutside);
		document.addEventListener('keydown', handleEscape);

		return () => {
			document.removeEventListener('pointerdown', handleOutside);
			document.removeEventListener('keydown', handleEscape);
		};
	}, [open]);

	const selectReaction = async (emoji: ReactionEmoji) => {
		if (disabled || busy) return;

		setOpen(false);
		setBusy(true);

		try {
			await onReact(
				message._id,
				myReaction === emoji ? null : emoji
			);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div
			ref={containerRef}
			className={`group/reaction flex min-w-0 max-w-[85%] flex-col lg:max-w-2xl ${
				isOwnMessage ? 'items-end' : 'items-start'
			}`}
		>
			<div
				className='relative w-full min-w-0'
				onPointerDown={(event) => {
					if (disabled || event.pointerType === 'mouse') return;

					pressStart.current = {
						x: event.clientX,
						y: event.clientY,
					};

					cancelPress();
					pressTimer.current = setTimeout(() => setOpen(true), 500);
				}}
				onPointerMove={(event) => {
					if (
						Math.abs(event.clientX - pressStart.current.x) > 10 ||
						Math.abs(event.clientY - pressStart.current.y) > 10
					) {
						cancelPress();
					}
				}}
				onPointerUp={cancelPress}
				onPointerCancel={cancelPress}
				onPointerLeave={cancelPress}
				onContextMenu={(event) => {
					if (!disabled && open) event.preventDefault();
				}}
			>
				{children}

				{!disabled && (
					<button
						type='button'
						aria-label='React to message'
						aria-expanded={open}
						title='React to message'
						disabled={busy}
						onPointerDown={(event) => event.stopPropagation()}
						onClick={() => setOpen((previous) => !previous)}
						className={`absolute top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-purple-100 bg-white text-gray-500 shadow-sm transition hover:bg-purple-50 hover:text-[#641368] focus-visible:opacity-100 disabled:opacity-50 ${
							isOwnMessage ? '-left-9' : '-right-9'
						} ${
							open
								? 'opacity-100'
								: 'opacity-100 md:opacity-0 md:group-hover/reaction:opacity-100 md:group-focus-within/reaction:opacity-100'
						}`}
					>
						<SmilePlus className='h-4 w-4' />
					</button>
				)}
			</div>

			{open && !disabled && (
				<div
					role='group'
					aria-label='Choose a reaction'
					className='z-10 mt-1 flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-purple-100 bg-white p-1.5 shadow-lg'
				>
					{REACTION_EMOJIS.map((emoji) => (
						<button
							key={emoji}
							type='button'
							aria-label={`React ${emoji}`}
							aria-pressed={myReaction === emoji}
							disabled={busy}
							title={myReaction === emoji ? 'Remove reaction' : `React ${emoji}`}
							onClick={() => void selectReaction(emoji)}
							className={`flex h-8 w-8 items-center justify-center rounded-full text-xl transition hover:scale-110 hover:bg-purple-50 ${
								myReaction === emoji
									? 'bg-purple-100 ring-1 ring-purple-400'
									: ''
							}`}
						>
							{emoji}
						</button>
					))}
				</div>
			)}

			{counts.length > 0 && (
				<div
					className='mt-1 flex flex-wrap gap-1'
					aria-label='Message reactions'
				>
					{counts.map(({ emoji, count }) => (
						<button
							key={emoji}
							type='button'
							disabled={disabled || busy}
							aria-label={`${emoji}, ${count} reaction${count === 1 ? '' : 's'}`}
							aria-pressed={myReaction === emoji}
							title={myReaction === emoji ? 'Remove your reaction' : 'React with this emoji'}
							onClick={() => void selectReaction(emoji)}
							className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition hover:bg-purple-50 ${
								myReaction === emoji
									? 'border-purple-400 bg-purple-100 text-[#641368]'
									: 'border-gray-200 bg-white text-gray-600'
							}`}
						>
							<span className='text-sm'>{emoji}</span>
							<span>{count}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
};
