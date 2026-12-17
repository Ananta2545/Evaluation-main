import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Smile } from 'lucide-react';
import { REACTION_EMOJIS, countsOf, myReactionOf } from '~/utils/messages';

const EmojiMartPanel = lazy(() => import('./EmojiMartPanel'));
import { fileUrl } from '~/lib/api';
import type { Message } from '~/types';

export interface PanelAnchor {
	top: number;
	bottom: number;
	left: number;
	right: number;
}

/**
 * Floats a reaction panel above everything (header, sidebar, scroll clipping)
 * via a portal. Measures after mount, flips above/below on viewport edges,
 * and re-runs when measureKey changes (search text, category, count).
 */
export const AnchoredPanel = ({
	anchor,
	place,
	measureKey,
	children,
}: {
	anchor: PanelAnchor;
	place: 'above' | 'below';
	measureKey: string;
	children: React.ReactNode;
}) => {
	const ref = useRef<HTMLDivElement>(null);
	const last = useRef('');
	const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const position = () => {
			const h = el.offsetHeight;
			const w = el.offsetWidth;
			if (!h || !w) return;
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			let p = place;
			if (place === 'above' && anchor.top - 8 - h < 8) p = 'below';
			if (place === 'below' && anchor.bottom + 8 + h > vh - 8) p = 'above';
			const top = Math.min(Math.max(8, p === 'above' ? anchor.top - 8 - h : anchor.bottom + 8), Math.max(8, vh - h - 8));
			const cx = (anchor.left + anchor.right) / 2;
			const left = Math.min(Math.max(8, cx - w / 2), Math.max(8, vw - w - 8));
			const key = `${top}|${left}`;
			if (key !== last.current) {
				last.current = key;
				setStyle({ top, left });
			}
		};
		position();
		// The lazy emoji index changes the panel size after load; stay glued and inside the viewport.
		const ro = new ResizeObserver(position);
		ro.observe(el);
		return () => ro.disconnect();
	}, [anchor, place, measureKey]);
	return createPortal(
		<div ref={ref} style={{ position: 'fixed', zIndex: 200, ...style }} onClick={(e) => e.stopPropagation()}>
			{children}
		</div>,
		document.body
	);
};

export interface ReactionPerson {
	id: string;
	name: string;
	avatarUrl?: string | null;
	isMe: boolean;
}

/** Grayscale smiley that appears on hover/focus (always visible on touch layouts). */
export const ReactionTrigger = ({
	label,
	expanded,
	onOpen,
}: {
	label: string;
	expanded: boolean;
	onOpen: () => void;
}) => (
	<button
		type='button'
		data-reaction-toggle='trigger'
		aria-label={label}
		aria-haspopup='dialog'
		aria-expanded={expanded}
		title='Add a reaction'
		onClick={(e) => {
			e.stopPropagation();
			onOpen();
		}}
		className='reaction-trigger pointer-events-auto flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 opacity-100 shadow-md transition-all hover:scale-105 hover:text-gray-700 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
	>
		<Smile className='h-3.5 w-3.5' aria-hidden />
	</button>
);

interface ToolbarProps {
	messageId: string;
	current: string | null;
	onPick: (messageId: string, emoji: string) => void;
	onOpenFull: () => void;
	onClose: () => void;
}

/** Compact six-emoji toolbar with a + button. Never shows a large grid itself. */
export const QuickReactionToolbar = ({ messageId, current, onPick, onOpenFull, onClose }: ToolbarProps) => {
	const firstRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		firstRef.current?.focus();
	}, []);
	return (
		<div
			role='dialog'
			aria-label='Pick a reaction'
			onClick={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === 'Escape') {
					e.stopPropagation();
					onClose();
				}
			}}
			className='reaction-toolbar flex items-center gap-0.5 rounded-full border border-gray-200 bg-white px-1.5 py-1 shadow-xl max-w-[calc(100vw-3rem)]'
		>
			{REACTION_EMOJIS.map((emoji, i) => (
				<button
					key={emoji}
					ref={i === 0 ? firstRef : undefined}
					type='button'
					aria-label={`React with ${emoji}`}
					aria-pressed={current === emoji}
					title={current === emoji ? `${emoji} (your current reaction)` : emoji}
					onClick={() => onPick(messageId, emoji)}
					className={`reaction-option rounded-full px-1.5 py-1 text-xl leading-none transition-all hover:scale-125 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
						current === emoji ? 'bg-purple-100 ring-1 ring-purple-300' : ''
					}`}
				>
					{emoji}
				</button>
			))}
			<button
				type='button'
				aria-label='Choose emoji'
				title='More emojis'
				onClick={(e) => {
					e.stopPropagation();
					onOpenFull();
				}}
				className='ml-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-gray-300 text-gray-500 transition-colors hover:border-purple-300 hover:bg-purple-50 hover:text-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300'
			>
				<Plus className='h-4 w-4' aria-hidden />
			</button>
		</div>
	);
};

interface FullPickerProps {
	onPick: (emoji: string) => void;
	onClose: () => void;
}

/**
 * Full WhatsApp-style emoji browser (emoji-mart): search, recents, categories,
 * keyboard navigation. Fixed size so the floating panel never shifts while browsing.
 */
export const FullEmojiPicker = ({ onPick, onClose }: FullPickerProps) => (
	<div
		role='dialog'
		aria-label='Choose emoji'
		onClick={(e) => e.stopPropagation()}
		onKeyDown={(e) => {
			if (e.key === 'Escape') {
				e.stopPropagation();
				onClose();
			}
		}}
		className='reaction-full-picker h-auto max-h-[calc(100vh-4rem)] w-auto max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl'
	>
		<Suspense
			fallback={
				<div className='flex h-full items-center justify-center gap-2 p-6 text-sm text-gray-500' aria-label='Loading emojis'>
					<span className='h-4 w-4 animate-spin rounded-full border-2 border-purple-300 border-t-purple-600' aria-hidden />
					Loading emojis…
				</div>
			}
		>
			<EmojiMartPanel onPick={onPick} />
		</Suspense>
	</div>
);
interface BadgesProps {
	message: Message;
	me: string;
	onInspect: (emoji: string) => void;
}

/** Badges pinned to the bubble's lower-right edge. Count shows only when 2+. */
export const ReactionBadges = ({ message, me, onInspect }: BadgesProps) => {
	const counts = message.reactionCounts && Object.keys(message.reactionCounts).length ? message.reactionCounts : countsOf(message.reactions);
	const entries = Object.entries(counts);
	if (!entries.length) return null;
	const mine = myReactionOf(message.reactions, me);
	return (
		<div className='pointer-events-none absolute -bottom-3 right-2 z-10 flex max-w-[calc(100%-1rem)] gap-1' role='group' aria-label='Reactions'>
			{entries.map(([emoji, count]) => {
				const selected = mine === emoji;
				return (
					<button
						key={emoji}
						type='button'
						data-reaction-toggle='badge'
					aria-pressed={selected}
						aria-label={`${emoji}${count > 1 ? `, ${count} reactions` : ''}${selected ? ', including yours' : ''}. Activate to see who reacted.'`}
						onClick={(e) => {
							e.stopPropagation();
							onInspect(emoji);
						}}
						className={`reaction-badge pointer-events-auto flex items-center gap-0.5 rounded-full border bg-white py-0.5 pl-1.5 shadow-md transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
							count > 1 ? 'pr-1.5' : 'pr-1.5'
						} ${selected ? 'border-purple-300 ring-1 ring-purple-200' : 'border-gray-200'}`}
					>
						<span aria-hidden className='text-[13px] leading-none'>
							{emoji}
						</span>
						{count > 1 && <span className='reaction-count text-[11px] font-semibold tabular-nums text-gray-600'>{count}</span>}
					</button>
				);
			})}
		</div>
	);
};

interface DetailsProps {
	emoji: string;
	count: number;
	people: ReactionPerson[];
	onRemove: () => void;
	onClose: () => void;
}

/** Who-reacted popover for one emoji, with an explicit remove action for the current user. */
export const ReactionDetails = ({ emoji, count, people, onRemove, onClose }: DetailsProps) => (
	<div
		role='dialog'
		aria-label={`Reactions to ${emoji}`}
		onClick={(e) => e.stopPropagation()}
		onKeyDown={(e) => {
			if (e.key === 'Escape') {
				e.stopPropagation();
				onClose();
			}
		}}
		className='reaction-details w-56 max-w-[calc(100vw-3rem)] rounded-xl border border-gray-200 bg-white p-2 shadow-xl'
	>
		<div className='mb-1.5 flex items-center gap-2 px-1'>
			<span aria-hidden className='text-2xl leading-none'>
				{emoji}
			</span>
			<span className='text-sm font-semibold text-gray-900'>
				{count} {count === 1 ? 'reaction' : 'reactions'}
			</span>
		</div>
		<ul className='max-h-44 space-y-0.5 overflow-y-auto overscroll-contain'>
			{people.map((p) => (
				<li key={p.id} className='flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-gray-50'>
					{p.avatarUrl ? (
						<img src={fileUrl(p.avatarUrl)} alt='' className='h-6 w-6 flex-shrink-0 rounded-full object-cover' />
					) : (
						<span aria-hidden className='flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-purple-100 text-[11px] font-semibold text-purple-800'>
							{(p.name || '?').trim().charAt(0).toUpperCase()}
						</span>
					)}
					<span className='min-w-0 flex-1 truncate text-sm text-gray-800'>
						{p.name}
						{p.isMe && <span className='ml-1 text-xs font-medium text-purple-700'>(You)</span>}
					</span>
					{p.isMe && (
						<button
							type='button'
							onClick={onRemove}
							aria-label='Remove reaction'
							className='flex-shrink-0 rounded-full px-2 py-0.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300'
						>
							Remove
						</button>
					)}
				</li>
			))}
		</ul>
	</div>
);
