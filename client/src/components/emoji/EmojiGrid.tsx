import { useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';

const COLUMNS = 8;

interface EmojiGridProps {
	emojis: string[];
	onSelect: (emoji: string, event: MouseEvent) => void;
}

/** One category. The grid is a single Tab stop; the arrow keys, Home and End move inside it. */
export const EmojiGrid = ({ emojis, onSelect }: EmojiGridProps) => {
	const [active, setActive] = useState(0);
	const buttons = useRef<(HTMLButtonElement | null)[]>([]);

	const handleKeyDown = (event: KeyboardEvent) => {
		const targets: Record<string, number> = {
			ArrowLeft: active - 1,
			ArrowRight: active + 1,
			ArrowUp: active - COLUMNS,
			ArrowDown: active + COLUMNS,
			Home: 0,
			End: emojis.length - 1,
		};
		const next = targets[event.key];
		if (next === undefined) return;
		event.preventDefault();
		if (next >= 0 && next < emojis.length) buttons.current[next]?.focus();
	};

	return (
		<div className='grid grid-cols-8 gap-0.5' onKeyDown={handleKeyDown}>
			{emojis.map((emoji, index) => (
				<button
					key={emoji}
					ref={(el) => (buttons.current[index] = el)}
					type='button'
					tabIndex={index === active ? 0 : -1}
					onFocus={() => setActive(index)}
					onClick={(event) => onSelect(emoji, event)}
					className='flex aspect-square items-center justify-center rounded-lg text-xl hover:bg-purple-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-purple-500'
				>
					{emoji}
				</button>
			))}
		</div>
	);
};
