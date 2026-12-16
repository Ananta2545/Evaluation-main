import { Check, CheckCheck, Clock, MoreVertical, Reply } from 'lucide-react';
import { useRef, useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import LinkifiedText from '~/components/LinkifiedText';
import { QuotedReplyPreview } from '~/components/QuotedReplyPreview';
import RenderAttachment from '~/components/RenderAttachment';
import { fileUrl } from '~/lib/api';
import type { Message } from '~/types';
import { fileFormat } from '~/utils/files';
import { formatClock } from '~/utils/format';

interface MessageBubbleProps {
	msg: Message;
	currentUserId?: string;
	partnerName?: string;
	continuesGroup: boolean;
	highlighted: boolean;
	onReply: (msg: Message) => void;
	onRetry: (id: string) => void;
	onJumpToMessage: (targetId: string) => void;
	registerElement: (id: string, el: HTMLDivElement | null) => void;
}

const SWIPE_THRESHOLD = 48;
const MAX_SWIPE_OFFSET = 56;
const INTERACTIVE_SELECTOR = 'a, button, input, audio, video, [role="menuitem"]';

export const MessageBubble = ({
	msg,
	currentUserId,
	partnerName,
	continuesGroup,
	highlighted,
	onReply,
	onRetry,
	onJumpToMessage,
	registerElement,
}: MessageBubbleProps) => {
	const isUserMessage = msg.sender === currentUserId;
	const showTail = !continuesGroup;
	const canReply = msg.status !== 'sending' && msg.status !== 'failed';

	// Touch swipe-to-reply state
	const [swipeX, setSwipeX] = useState(0);
	const touchRef = useRef<{ x: number; y: number; active: boolean; lockedHorizontal: boolean } | null>(null);

	const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
		if (!canReply || e.touches.length !== 1) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest(INTERACTIVE_SELECTOR)) return;
		const touch = e.touches[0]!;
		touchRef.current = { x: touch.clientX, y: touch.clientY, active: true, lockedHorizontal: false };
	};

	const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
		const state = touchRef.current;
		if (!state?.active || e.touches.length !== 1) return;
		const touch = e.touches[0]!;
		const dx = touch.clientX - state.x;
		const dy = touch.clientY - state.y;

		if (!state.lockedHorizontal) {
			if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
				state.active = false;
				setSwipeX(0);
				return;
			}
			if (dx > 12 && dx > Math.abs(dy) * 1.4) {
				state.lockedHorizontal = true;
			} else {
				return;
			}
		}

		setSwipeX(Math.max(0, Math.min(dx, MAX_SWIPE_OFFSET)));
	};

	const finishSwipe = () => {
		const triggered = swipeX >= SWIPE_THRESHOLD;
		touchRef.current = null;
		setSwipeX(0);
		if (triggered && canReply) onReply(msg);
	};

	const replySenderLabel = (senderId?: string) => (senderId === currentUserId ? 'You' : partnerName || 'User');

	const actionMenu = canReply ? (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type='button'
					aria-label='Message options'
					title='Message options'
					className='mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-400 opacity-70 transition-opacity hover:bg-gray-200/70 hover:text-gray-700 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#641368]/60 data-[state=open]:opacity-100 sm:opacity-0 sm:group-hover:opacity-100'
				>
					<MoreVertical size={15} />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align={isUserMessage ? 'end' : 'start'}
				className='w-36 rounded-xl border-gray-200 p-1 shadow-lg'
				onCloseAutoFocus={(e) => e.preventDefault()}
			>
				<DropdownMenuItem
					onSelect={() => onReply(msg)}
					className='cursor-pointer gap-2 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'
				>
					<Reply size={15} className='text-purple-600' />
					Reply
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	) : null;

	return (
		<div
			ref={(el) => registerElement(msg._id, el)}
			onTouchStart={handleTouchStart}
			onTouchMove={handleTouchMove}
			onTouchEnd={finishSwipe}
			onTouchCancel={finishSwipe}
			className={`group relative flex items-start gap-1 ${isUserMessage ? 'justify-end' : 'justify-start'} ${continuesGroup ? '!mt-1' : ''}`}
		>
			{swipeX > 8 && (
				<div
					aria-hidden
					className='pointer-events-none absolute left-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-purple-100 text-[#641368] shadow-sm'
					style={{ opacity: Math.min(swipeX / SWIPE_THRESHOLD, 1) }}
				>
					<Reply size={15} />
				</div>
			)}

			{isUserMessage && actionMenu}

			<div
				style={swipeX ? { transform: `translateX(${swipeX}px)` } : undefined}
				className={`relative max-w-[85%] rounded-xl border px-4 py-3 shadow-sm transition-[transform,box-shadow,background-color] duration-200 lg:max-w-2xl ${
					isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'
				} ${showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''} ${
					highlighted ? 'ring-2 ring-[#641368]/70 ring-offset-2 ring-offset-gray-50' : ''
				}`}
			>
				{/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
				{showTail &&
					(isUserMessage ? (
						<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}>
							<path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' />
						</svg>
					) : (
						<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}>
							<path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' />
							{/* the bubble's grey border, continued around the tail */}
							<path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' />
						</svg>
					))}

				{msg.replyTo && (
					<QuotedReplyPreview
						reply={msg.replyTo}
						senderLabel={replySenderLabel(msg.replyTo.sender)}
						variant='bubble'
						isOwnBubble={isUserMessage}
						onClick={msg.replyTo.deleted ? undefined : () => onJumpToMessage(msg.replyTo!._id)}
					/>
				)}

				{msg.attachments?.map((attachment, index) => (
					<div className='mb-2 max-w-[100%]' key={index}>
						<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
					</div>
				))}
				{/* A very long word (or link) breaks inside the bubble instead of running out of it */}
				{msg.content && <LinkifiedText className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base' text={msg.content.trim()} />}
				<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? 'text-black/60' : 'text-gray-400'}`}>
					<span>{formatClock(msg.createdAt)}</span>
					{isUserMessage && (
						<span>
							{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
							{msg.status === 'failed' && (
								<button type='button' onClick={() => onRetry(msg._id)} className='font-medium text-red-600 underline'>
									Not sent, tap to retry
								</button>
							)}
							{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
							{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
							{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
						</span>
					)}
				</p>
			</div>

			{!isUserMessage && actionMenu}
		</div>
	);
};
