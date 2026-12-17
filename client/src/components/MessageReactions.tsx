import { useState } from 'react';
import type { Reaction } from '~/types';

// Must match REACTION_EMOJIS on the server
const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

interface Props {
	reactions: Reaction[];
	me: string;
	own: boolean;
	onReact: (emoji: string) => void;
}

/** The reaction chips under a bubble (with counts) and the button that opens the emoji picker */
export const MessageReactions = ({ reactions, me, own, onReact }: Props) => {
	const [open, setOpen] = useState(false);
	const counts = new Map<string, number>();
	reactions.forEach((r) => counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1));
	const mine = reactions.find((r) => r.user === me)?.emoji;

	const pick = (emoji: string) => {
		setOpen(false);
		onReact(emoji);
	};

	return (
		<>
			{counts.size > 0 && (
				<div className='mt-1 flex flex-wrap gap-1'>
					{[...counts].map(([emoji, n]) => (
						<button
							key={emoji}
							type='button'
							aria-label={`${emoji} ${n}`}
							aria-pressed={mine === emoji}
							onClick={() => pick(emoji)}
							className={`rounded-full border px-2 py-0.5 text-xs ${mine === emoji ? 'border-[#641368] bg-purple-100' : 'border-gray-200 bg-white'}`}
						>
							{emoji} {n}
						</button>
					))}
				</div>
			)}
			<div className='contents' onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
	<button
		type='button'
		aria-label='React to message'
		aria-expanded={open}
		onClick={() => setOpen((o) => !o)}
		className={`absolute top-1 h-7 w-7 rounded-full bg-white text-sm shadow opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto focus:opacity-100 ${own ? '-left-9' : '-right-9'}`}
	>
		🙂
	</button>
	{open && (
		<div className={`absolute top-full z-30 mt-1 flex gap-1 rounded-full border bg-white p-1 shadow-lg ${own ? 'right-0' : 'left-0'}`}>
			{EMOJIS.map((e) => (
				<button key={e} type='button' aria-label={`React ${e}`} onClick={() => pick(e)} className='h-8 w-8 rounded-full text-lg hover:bg-purple-50'>
					{e}
				</button>
			))}
		</div>
	)}
</div>
		</>
	);
};