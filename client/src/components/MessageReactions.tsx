import EmojiPicker, { EmojiStyle, SuggestionMode, Theme } from 'emoji-picker-react';
import { Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MessageReaction, ReactionEmoji } from '~/types';
import { REACTION_EMOJIS } from '~/utils/reactions';

interface ReactionPickerProps {
	selectedEmoji: string | null;
	isOwnMessage: boolean;
	placement: 'top' | 'bottom';
	onSelect: (emoji: ReactionEmoji) => void;
	onOpenFullPicker: () => void;
}

/** Floating quick-reaction bar shown on desktop hover or mobile long-press, with a "+" trigger for all emojis. */
export const ReactionPicker = ({ selectedEmoji, isOwnMessage, placement, onSelect, onOpenFullPicker }: ReactionPickerProps) => (
	<div
		role='toolbar'
		aria-label='Message reactions'
		className={`absolute z-30 ${isOwnMessage ? 'right-0' : 'left-0'} ${placement === 'top' ? 'bottom-full pb-1.5' : 'top-full pt-1.5'}`}
		onClick={(e) => e.stopPropagation()}
	>
		<div className='flex max-w-[calc(100vw-2rem)] items-center gap-0.5 rounded-full border border-purple-100 bg-white/95 px-1.5 py-1 shadow-lg backdrop-blur-sm'>
			{REACTION_EMOJIS.map((emoji) => {
				const isSelected = selectedEmoji === emoji;
				return (
					<button
						key={emoji}
						type='button'
						aria-label={`React with ${emoji}`}
						aria-pressed={isSelected}
						onClick={(e) => {
							e.stopPropagation();
							onSelect(emoji);
						}}
						className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
							isSelected ? 'bg-purple-100 ring-1 ring-[#641368]' : 'hover:bg-purple-50'
						}`}
					>
						{emoji}
					</button>
				);
			})}
			<button
				type='button'
				aria-label='More emojis'
				title='More emojis'
				onClick={(e) => {
					e.stopPropagation();
					onOpenFullPicker();
				}}
				className='flex h-8 w-8 items-center justify-center rounded-full text-gray-600 transition-colors hover:bg-purple-50 hover:text-[#641368] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368]'
			>
				<Plus className='h-4 w-4' />
			</button>
		</div>
	</div>
);

interface FullEmojiPickerPopoverProps {
	anchorEl: HTMLElement | null;
	isOwnMessage: boolean;
	pickerRef: RefObject<HTMLDivElement>;
	onSelect: (emoji: ReactionEmoji) => void;
	onClose: () => void;
}

/**
 * Complete Unicode emoji picker rendered in a viewport-clamped portal (popover on desktop, bottom sheet on mobile)
 * so it never clips or overflows inside the scrollable chat container.
 */
export const FullEmojiPickerPopover = ({ anchorEl, isOwnMessage, pickerRef, onSelect, onClose }: FullEmojiPickerPopoverProps) => {
	const [viewport, setViewport] = useState(() => ({
		width: typeof window !== 'undefined' ? window.innerWidth : 1024,
		height: typeof window !== 'undefined' ? window.innerHeight : 768,
	}));
	const [pos, setPos] = useState<{ top: number; left: number; width: number; height: number }>({
		top: 16,
		left: 16,
		width: 340,
		height: 390,
	});

	useEffect(() => {
		const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const isMobile = viewport.width < 640;

	useLayoutEffect(() => {
		if (isMobile) return;
		const width = Math.min(340, viewport.width - 24);
		const height = Math.min(390, viewport.height - 24);
		const rect = anchorEl?.getBoundingClientRect();
		if (!rect) {
			setPos({
				top: Math.max(12, (viewport.height - height) / 2),
				left: Math.max(12, (viewport.width - width) / 2),
				width,
				height,
			});
			return;
		}
		const preferredLeft = isOwnMessage ? rect.right - width : rect.left;
		const left = Math.min(Math.max(12, preferredLeft), viewport.width - width - 12);

		let top: number;
		if (rect.top - height - 8 >= 12) {
			top = rect.top - height - 8;
		} else if (rect.bottom + 8 + height <= viewport.height - 12) {
			top = rect.bottom + 8;
		} else {
			top = Math.max(12, viewport.height - height - 12);
		}
		setPos({ top, left, width, height });
	}, [anchorEl, isOwnMessage, isMobile, viewport.width, viewport.height]);

	const picker = (
		<EmojiPicker
			emojiStyle={EmojiStyle.NATIVE}
			theme={Theme.LIGHT}
			suggestedEmojisMode={SuggestionMode.RECENT}
			lazyLoadEmojis
			autoFocusSearch={!isMobile}
			previewConfig={{ showPreview: false }}
			searchPlaceholder='Search emojis'
			width={isMobile ? '100%' : pos.width}
			height={isMobile ? Math.min(400, Math.round(viewport.height * 0.65)) : pos.height}
			onEmojiClick={(emojiData) => onSelect(emojiData.emoji)}
		/>
	);

	if (typeof document === 'undefined') return null;

	return createPortal(
		isMobile ? (
			<div className='fixed inset-0 z-[200] flex items-end bg-black/25' onClick={onClose}>
				<div
					ref={pickerRef}
					role='dialog'
					aria-label='Emoji picker'
					onClick={(e) => e.stopPropagation()}
					className='w-full overflow-hidden rounded-t-2xl border-t border-purple-100 bg-white shadow-2xl'
					style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
				>
					{picker}
				</div>
			</div>
		) : (
			<div
				ref={pickerRef}
				role='dialog'
				aria-label='Emoji picker'
				onClick={(e) => e.stopPropagation()}
				style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width }}
				className='z-[200] overflow-hidden rounded-xl border border-purple-100 bg-white shadow-2xl'
			>
				{picker}
			</div>
		),
		document.body
	);
};

interface ReactionListProps {
	reactions?: MessageReaction[];
	currentUserId: string;
	isOwnMessage: boolean;
	onToggle: (emoji: ReactionEmoji) => void;
}

/** Aggregated reaction pills displayed beneath a message bubble. */
export const ReactionList = ({ reactions, currentUserId, isOwnMessage, onToggle }: ReactionListProps) => {
	const visible = reactions?.filter((r) => r.count > 0) ?? [];
	if (!visible.length) return null;

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${isOwnMessage ? 'justify-end' : 'justify-start'}`}>
			{visible.map((reaction) => {
				const reactedByMe = reaction.userIds.includes(currentUserId);
				return (
					<button
						key={reaction.emoji}
						type='button'
						aria-pressed={reactedByMe}
						aria-label={`${reaction.emoji} ${reaction.count} reaction${reaction.count === 1 ? '' : 's'}${reactedByMe ? ', selected' : ''}`}
						onClick={() => onToggle(reaction.emoji)}
						className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs leading-tight shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
							reactedByMe
								? 'border-[#641368] bg-purple-100 font-semibold text-[#641368]'
								: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
						}`}
					>
						<span className='text-sm leading-none'>{reaction.emoji}</span>
						<span className='tabular-nums'>{reaction.count}</span>
					</button>
				);
			})}
		</div>
	);
};
