import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MessageReaction } from '~/types';

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface PickerProps {
	open: boolean;
	align: 'left' | 'right';
	activeEmoji?: string;
	onSelect: (emoji: string) => void;
	onClose: () => void;
}

/** Floating quick-reaction bar above a message bubble */
export const ReactionPickerBar = ({ open, align, activeEmoji, onSelect, onClose }: PickerProps) => {
	const barRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		const onDown = (e: MouseEvent | TouchEvent) => {
			if (barRef.current && !barRef.current.contains(e.target as Node)) onClose();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		document.addEventListener('mousedown', onDown);
		document.addEventListener('touchstart', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('mousedown', onDown);
			document.removeEventListener('touchstart', onDown);
			document.removeEventListener('keydown', onKey);
		};
	}, [open, onClose]);

	return (
		<AnimatePresence>
			{open && (
				<motion.div
					ref={barRef}
					role='toolbar'
					aria-label='React to message'
					initial={{ opacity: 0, scale: 0.9, y: 4 }}
					animate={{ opacity: 1, scale: 1, y: 0 }}
					exit={{ opacity: 0, scale: 0.92, y: 4 }}
					transition={{ type: 'spring', stiffness: 480, damping: 30 }}
					className={`absolute -top-11 z-20 flex items-center gap-0.5 rounded-full border border-gray-200/90 bg-white/95 px-1.5 py-1 shadow-lg backdrop-blur-sm ${
						align === 'right' ? 'right-0' : 'left-0'
					}`}
				>
					{REACTION_EMOJIS.map((emoji) => {
						const active = activeEmoji === emoji;
						return (
							<motion.button
								key={emoji}
								type='button'
								whileHover={{ scale: 1.2 }}
								whileTap={{ scale: 0.9 }}
								onClick={() => {
									onSelect(emoji);
									onClose();
								}}
								aria-label={`React with ${emoji}`}
								aria-pressed={active}
								className={`flex h-7 w-7 items-center justify-center rounded-full text-base transition-colors ${
									active ? 'bg-purple-100 ring-1 ring-[#641368]/35' : 'hover:bg-gray-100'
								}`}
							>
								{emoji}
							</motion.button>
						);
					})}
				</motion.div>
			)}
		</AnimatePresence>
	);
};

interface PillsProps {
	reactions?: MessageReaction[];
	currentUserId?: string;
	partnerName?: string;
	align: 'left' | 'right';
	onToggle: (emoji: string) => void;
}

/** Compact grouped reaction pills with a WhatsApp-style "who reacted" popover on click */
export const ReactionPills = ({ reactions, currentUserId, partnerName = 'User', align, onToggle }: PillsProps) => {
	const [detailsOpen, setDetailsOpen] = useState(false);
	const detailsRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!detailsOpen) return;
		const onDown = (e: MouseEvent | TouchEvent) => {
			if (detailsRef.current && !detailsRef.current.contains(e.target as Node)) setDetailsOpen(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setDetailsOpen(false);
		};
		document.addEventListener('mousedown', onDown);
		document.addEventListener('touchstart', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('mousedown', onDown);
			document.removeEventListener('touchstart', onDown);
			document.removeEventListener('keydown', onKey);
		};
	}, [detailsOpen]);

	const grouped = useMemo(() => {
		if (!reactions?.length) return [];
		const map = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
		for (const r of reactions) {
			const mine = r.user === currentUserId;
			const label = mine ? 'You' : partnerName;
			const prev = map.get(r.emoji);
			if (prev) {
				prev.count += 1;
				if (mine) prev.mine = true;
				prev.names.push(label);
			} else {
				map.set(r.emoji, { emoji: r.emoji, count: 1, mine, names: [label] });
			}
		}
		return [...map.values()];
	}, [reactions, currentUserId, partnerName]);

	if (!grouped.length) return null;

	return (
		<div ref={detailsRef} className={`relative mt-1 flex flex-wrap gap-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
			<AnimatePresence initial={false}>
				{grouped.map(({ emoji, count, mine, names }) => (
					<motion.button
						key={emoji}
						type='button'
						layout
						initial={{ scale: 0.75, opacity: 0 }}
						animate={{ scale: 1, opacity: 1 }}
						exit={{ scale: 0.75, opacity: 0 }}
						whileTap={{ scale: 0.92 }}
						transition={{ type: 'spring', stiffness: 500, damping: 28 }}
						onClick={() => setDetailsOpen((o) => !o)}
						title={names.join(', ')}
						aria-label={`${emoji} by ${names.join(', ')}. Click to view details`}
						aria-expanded={detailsOpen}
						className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
							mine
								? 'border-[#641368]/35 bg-purple-50 text-[#641368]'
								: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
						}`}
					>
						<span className='leading-none'>{emoji}</span>
						{count > 1 && <span className='text-[11px] font-medium leading-none'>{count}</span>}
					</motion.button>
				))}
			</AnimatePresence>

			<AnimatePresence>
				{detailsOpen && (
					<motion.div
						role='dialog'
						aria-label='Message reactions'
						initial={{ opacity: 0, scale: 0.94, y: -4 }}
						animate={{ opacity: 1, scale: 1, y: 0 }}
						exit={{ opacity: 0, scale: 0.94, y: -4 }}
						transition={{ type: 'spring', stiffness: 460, damping: 30 }}
						className={`absolute top-full z-30 mt-1.5 min-w-[190px] rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg ${
							align === 'right' ? 'right-0' : 'left-0'
						}`}
					>
						<p className='px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-400'>
							Reactions ({reactions?.length})
						</p>
						<div className='space-y-0.5'>
							{reactions?.map((r) => {
								const mine = r.user === currentUserId;
								return mine ? (
									<button
										key={`${r.user}-${r.emoji}`}
										type='button'
										onClick={() => {
											onToggle(r.emoji);
											setDetailsOpen(false);
										}}
										className='flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-purple-50'
									>
										<div className='min-w-0'>
											<p className='text-xs font-medium text-gray-900'>You</p>
											<p className='text-[10px] text-gray-400'>Click to remove</p>
										</div>
										<span className='text-base leading-none'>{r.emoji}</span>
									</button>
								) : (
									<div key={`${r.user}-${r.emoji}`} className='flex items-center justify-between gap-3 rounded-lg px-2 py-1.5'>
										<p className='truncate text-xs font-medium text-gray-800'>{partnerName}</p>
										<span className='text-base leading-none'>{r.emoji}</span>
									</div>
								);
							})}
						</div>
					</motion.div>
				)}
			</AnimatePresence>
		</div>
	);
};
