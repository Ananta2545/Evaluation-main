import { SmilePlus } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu';
import type { Message } from '~/types';

const EMOJIS = [
    { emoji: '👍', label: 'Like' },
    { emoji: '❤️', label: 'Love' },
    { emoji: '😂', label: 'Laugh' },
    { emoji: '😮', label: 'Surprised' },
    { emoji: '😢', label: 'Sad' },
    { emoji: '🙏', label: 'Thanks' },
];

interface ReactionPickerProps {
    message: Message;
    currentUserId: string;
    onReact: (messageId: string, emoji: string | null) => Promise<void>;
    className?: string;
    children: ReactNode;
}

/** Adds reactions to a bubble without changing its existing content. */
export const ReactionPicker = ({ message, currentUserId, onReact, className, children }: ReactionPickerProps) => {
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const pressTimer = useRef<ReturnType<typeof setTimeout>>();
    const startPoint = useRef<{ x: number; y: number } | null>(null);

    const canReact = !!currentUserId && message.status !== 'sending' && message.status !== 'failed';
    const reactions = message.reactions || [];
    const selected = reactions.find((r) => r.userId === currentUserId)?.emoji;

    const counts: Record<string, number> = {};
    for (const reaction of reactions) {
        counts[reaction.emoji] = (counts[reaction.emoji] || 0) + 1;
    }

    const cancelPress = () => {
        clearTimeout(pressTimer.current);
        startPoint.current = null;
    };

    useEffect(() => () => clearTimeout(pressTimer.current), []);

    // Long press on touch screens; scrolling or interacting with media cancels it.
    const beginPress = (event: PointerEvent<HTMLDivElement>) => {
        if (!canReact || pendingRef.current || event.pointerType !== 'touch') return;
        if ((event.target as Element).closest('button, a, input, video, audio')) return;
        cancelPress();
        startPoint.current = { x: event.clientX, y: event.clientY };
        pressTimer.current = setTimeout(() => {
            setOpen(true);
            startPoint.current = null;
        }, 500);
    };

    const movePress = (event: PointerEvent<HTMLDivElement>) => {
        const start = startPoint.current;
        if (start && (Math.abs(event.clientX - start.x) > 8 || Math.abs(event.clientY - start.y) > 8)) {
            cancelPress();
        }
    };

    const choose = async (emoji: string) => {
        if (!canReact || pendingRef.current) return;
        pendingRef.current = true;
        setPending(true);
        setOpen(false);
        try {
            await onReact(message._id, selected === emoji ? null : emoji);
        } finally {
            pendingRef.current = false;
            setPending(false);
        }
    };

    return (
        <div
            className={`group ${className || ''}`}
            onPointerDown={beginPress}
            onPointerMove={movePress}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
        >
            {children}

            {canReact && (
                <div className='mt-1 flex flex-wrap items-center gap-1'>
                    {Object.entries(counts).map(([emoji, count]) => (
                        <button
                            key={emoji}
                            type='button'
                            disabled={pending}
                            aria-label={`${emoji} ${count} reaction${count === 1 ? '' : 's'}`}
                            aria-pressed={selected === emoji}
                            title={selected === emoji ? 'Remove your reaction' : 'React with this emoji'}
                            onClick={() => void choose(emoji)}
                            className={`flex min-h-7 items-center gap-1 rounded-full border px-2 text-xs shadow-sm disabled:opacity-50 ${selected === emoji ? 'border-purple-500 bg-purple-100 text-purple-800' : 'border-purple-100 bg-white text-gray-700 hover:bg-purple-50'}`}
                        >
                            <span className='text-sm'>{emoji}</span>
                            <span>{count}</span>
                        </button>
                    ))}

                    <DropdownMenu open={open} onOpenChange={setOpen}>
                        <DropdownMenuTrigger asChild>
                            <button
                                type='button'
                                disabled={pending}
                                aria-label='React to message'
                                title='React to message'
                                className='flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-purple-100 hover:text-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:opacity-50'
                            >
                                <SmilePlus size={17} />
                            </button>
                        </DropdownMenuTrigger>

                        <DropdownMenuContent side='top' align='center' className='z-[150] flex max-w-[calc(100vw-24px)] flex-wrap gap-1 rounded-full border-purple-100 bg-white p-1.5 shadow-lg'>
                            {EMOJIS.map(({ emoji, label }) => (
                                <DropdownMenuItem
                                    key={emoji}
                                    aria-label={selected === emoji ? `Remove ${label} reaction` : `React: ${label}`}
                                    onSelect={() => void choose(emoji)}
                                    className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full p-1 text-xl focus:bg-purple-100 ${selected === emoji ? 'bg-purple-100 ring-1 ring-purple-500' : ''}`}
                                >
                                    {emoji}
                                </DropdownMenuItem>
                            ))}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            )}
        </div>
    );
};
