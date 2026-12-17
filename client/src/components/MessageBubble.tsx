import { Check, CheckCheck, Clock, Plus, SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import LinkifiedText from '~/components/LinkifiedText';
import RenderAttachment from '~/components/RenderAttachment';
import { fileUrl } from '~/lib/api';
import type { Message } from '~/types';
import { fileFormat } from '~/utils/files';
import { formatClock } from '~/utils/format';
import { groupReactions } from '~/utils/messages';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const MORE_EMOJIS = ['🔥', '🎉', '👏', '💯', '😍', '🤔', '🙌', '👌', '🥳', '😎', '💔', '🤯'];
const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE_PX = 10;

interface MessageBubbleProps {
	message: Message;
	me: string;
	isUserMessage: boolean;
	continuesGroup: boolean;
	openBelow?: boolean;
	pickerOpen: boolean;
	onTogglePicker: (messageId: string) => void;
	onClosePicker: () => void;
	onReact: (messageId: string, emoji: string | null) => void;
	onRetry: (messageId: string) => void;
}

/** Single chat message bubble with tail, attachments, ticks, reaction picker (hover + long-press), and reaction pills. */
export const MessageBubble = ({
	message: msg,
	me,
	isUserMessage,
	continuesGroup,
	openBelow = false,
	pickerOpen,
	onTogglePicker,
	onClosePicker,
	onReact,
	onRetry,
}: MessageBubbleProps) => {
	const [showMore, setShowMore] = useState(false);
	const pickerRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pressOrigin = useRef<{ x: number; y: number } | null>(null);
	const suppressClick = useRef(false);

	const showTail = !continuesGroup;
	const canReact = msg.status !== 'sending' && msg.status !== 'failed';
	const myReaction = msg.reactions?.find((r) => r.user === me)?.emoji;
	const groupedReactions = groupReactions(msg.reactions, me);

	useEffect(() => {
		if (!pickerOpen) {
			setShowMore(false);
			return;
		}
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (pickerRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
			onClosePicker();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClosePicker();
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [pickerOpen, onClosePicker]);

	useEffect(() => {
		return () => {
			if (pressTimer.current) clearTimeout(pressTimer.current);
		};
	}, []);

	const clearLongPress = () => {
		if (pressTimer.current) {
			clearTimeout(pressTimer.current);
			pressTimer.current = null;
		}
		pressOrigin.current = null;
	};

	const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
		if (!canReact || e.touches.length !== 1) return;
		const touch = e.touches[0];
		pressOrigin.current = { x: touch.clientX, y: touch.clientY };
		clearTimeout(pressTimer.current ?? undefined);
		pressTimer.current = setTimeout(() => {
			pressTimer.current = null;
			suppressClick.current = true;
			if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
				navigator.vibrate(10);
			}
			onTogglePicker(msg._id);
		}, LONG_PRESS_MS);
	};

	const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
		if (!pressOrigin.current || e.touches.length !== 1) return;
		const touch = e.touches[0];
		const dx = Math.abs(touch.clientX - pressOrigin.current.x);
		const dy = Math.abs(touch.clientY - pressOrigin.current.y);
		if (dx > MOVE_TOLERANCE_PX || dy > MOVE_TOLERANCE_PX) clearLongPress();
	};

	const pickEmoji = (emoji: string) => {
		onReact(msg._id, emoji);
		onClosePicker();
	};

	return (
		<div className={`group flex ${isUserMessage ? 'justify-end' : 'justify-start'} ${continuesGroup ? '!mt-1' : ''}`}>
			<div className={`flex max-w-[85%] flex-col lg:max-w-2xl ${isUserMessage ? 'items-end' : 'items-start'}`}>
				<div className={`relative flex items-center gap-1.5 ${isUserMessage ? 'flex-row' : 'flex-row-reverse'}`}>
					{canReact && (
						<button
							ref={triggerRef}
							type='button'
							aria-label='React to message'
							aria-expanded={pickerOpen}
							title='React'
							onClick={() => onTogglePicker(msg._id)}
							className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm transition-opacity hover:bg-purple-50 hover:text-[#641368] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
								pickerOpen ? 'opacity-100 text-[#641368]' : 'opacity-0 group-hover:opacity-100'
							}`}
						>
							<SmilePlus size={15} />
						</button>
					)}

					<div
						onTouchStart={handleTouchStart}
						onTouchMove={handleTouchMove}
						onTouchEnd={clearLongPress}
						onTouchCancel={clearLongPress}
						onContextMenu={(e) => {
							if (suppressClick.current) {
								e.preventDefault();
								suppressClick.current = false;
							}
						}}
						className={`relative min-w-0 rounded-xl border px-4 py-3 shadow-sm ${
							isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'
						} ${showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''}`}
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

						{pickerOpen && (
							<div
								ref={pickerRef}
								role='dialog'
								aria-label='Choose a reaction'
								className={`absolute z-30 w-max max-w-[calc(100vw-2rem)] rounded-2xl border border-purple-100 bg-white p-1.5 shadow-lg ${
									openBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
								} ${isUserMessage ? 'right-0' : 'left-0'}`}
							>
								<div className='flex items-center gap-1'>
									{QUICK_EMOJIS.map((emoji) => {
										const active = myReaction === emoji;
										return (
											<button
												key={emoji}
												type='button'
												onClick={() => pickEmoji(emoji)}
												aria-label={`React with ${emoji}${active ? ' (remove)' : ''}`}
												aria-pressed={active}
												className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-110 hover:bg-purple-50 ${
													active ? 'bg-purple-100 ring-1 ring-[#641368]' : ''
												}`}
											>
												{emoji}
											</button>
										);
									})}
									<button
										type='button'
										aria-label={showMore ? 'Fewer emojis' : 'More emojis'}
										aria-expanded={showMore}
										onClick={() => setShowMore((v) => !v)}
										className={`flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-[#641368] ${
											showMore ? 'bg-purple-50 text-[#641368]' : ''
										}`}
									>
										<Plus size={16} className={`transition-transform ${showMore ? 'rotate-45' : ''}`} />
									</button>
								</div>
								{showMore && (
									<div className='mt-1.5 grid grid-cols-6 gap-1 border-t border-gray-100 pt-1.5'>
										{MORE_EMOJIS.map((emoji) => {
											const active = myReaction === emoji;
											return (
												<button
													key={emoji}
													type='button'
													onClick={() => pickEmoji(emoji)}
													aria-label={`React with ${emoji}${active ? ' (remove)' : ''}`}
													aria-pressed={active}
													className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-110 hover:bg-purple-50 ${
														active ? 'bg-purple-100 ring-1 ring-[#641368]' : ''
													}`}
												>
													{emoji}
												</button>
											);
										})}
									</div>
								)}
							</div>
						)}
					</div>
				</div>

				{groupedReactions.length > 0 && (
					<div className={`mt-1 flex flex-wrap gap-1 ${isUserMessage ? 'justify-end' : 'justify-start'}`}>
						{groupedReactions.map((r) => (
							<button
								key={r.emoji}
								type='button'
								onClick={() => onReact(msg._id, r.emoji)}
								aria-label={`React with ${r.emoji}, count ${r.count}${r.reactedByMe ? ', your reaction, click to remove' : ''}`}
								aria-pressed={r.reactedByMe}
								className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
									r.reactedByMe
										? 'border-[#641368]/40 bg-purple-100 font-semibold text-[#641368]'
										: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
								}`}
							>
								<span className='leading-none'>{r.emoji}</span>
								<span className='text-[11px] tabular-nums leading-none'>{r.count}</span>
							</button>
						))}
					</div>
				)}
			</div>
		</div>
	);
};
