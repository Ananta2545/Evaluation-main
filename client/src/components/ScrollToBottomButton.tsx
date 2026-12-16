import { ChevronDown } from 'lucide-react';
import { cn } from '~/lib/utils';
import { formatUnreadBadge } from '~/utils/scrollUnread';

interface ScrollToBottomButtonProps {
	visible: boolean;
	count: number;
	onClick: () => void;
	className?: string;
}

/** Floating action button shown when scrolled up in a conversation, with an optional new-message badge. */
export const ScrollToBottomButton = ({ visible, count, onClick, className }: ScrollToBottomButtonProps) => {
	if (!visible) return null;

	const label = count > 0 ? `Scroll to bottom, ${count} new ${count === 1 ? 'message' : 'messages'}` : 'Scroll to bottom';

	return (
		<button
			type='button'
			onClick={onClick}
			aria-label={label}
			title={label}
			className={cn(
				'absolute bottom-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-purple-200 bg-white text-[#641368] shadow-md transition-all hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#641368]/40 active:scale-95',
				className
			)}
		>
			<ChevronDown className='h-5 w-5' aria-hidden='true' />
			{count > 0 && (
				<span
					aria-hidden='true'
					className='absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#641368] px-1.5 text-[11px] font-bold leading-none text-white shadow-sm'
				>
					{formatUnreadBadge(count)}
				</span>
			)}
		</button>
	);
};
