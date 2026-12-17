
import { useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';

const categories = {
    Smileys: ['😀', '😂', '😊', '😍', '🥰', '😎', '🤔', '😅', '😢', '😭', '😡', '😴'],
    Gestures: ['👍', '👎', '👏', '🙌', '🙏', '👋', '✌️', '🤝', '💪', '👌', '🤞', '🤟'],
    Hearts: ['❤️', '💜', '💙', '💚', '💛', '🧡', '🖤', '🤍', '💕', '💖', '💔', '💗'],
    Objects: ['🔥', '🎉', '🎂', '🎁', '⭐', '💯', '🚀', '🏆', '🎵', '☀️', '🌈', '✨'],
};

type Category = keyof typeof categories;

interface EmojiPickerProps {
    onSelect: (emoji: string) => void;
    disabled?: boolean;
}

export function EmojiPicker({ onSelect, disabled }: EmojiPickerProps) {
    const [open, setOpen] = useState(false);
    const [category, setCategory] = useState<Category>('Smileys');
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;

        const handleOutside = (event: PointerEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) {
                setOpen(false);
            }
        };

        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false);
                buttonRef.current?.focus();
            }
        };

        document.addEventListener('pointerdown', handleOutside);
        document.addEventListener('keydown', handleEscape);

        panelRef.current?.querySelector('button')?.focus();

        return () => {
            document.removeEventListener('pointerdown', handleOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, [open]);

    useEffect(() => {
        if (disabled) setOpen(false);
    }, [disabled]);

    return (
        <div ref={containerRef} className="relative shrink-0">
            <button
                ref={buttonRef}
                type="button"
                disabled={disabled}
                aria-label="Emoji picker"
                aria-expanded={open}
                aria-haspopup="dialog"
                title="Emoji picker"
                onClick={() => setOpen(!open)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-gray-500 hover:bg-purple-50 hover:text-purple-600 disabled:opacity-50"
            >
                <Smile size={22} />
            </button>

            {open && (
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-label="Choose an emoji"
                    className="absolute bottom-12 left-0 z-50 w-64 rounded-xl border border-gray-200 bg-white p-3 shadow-xl"
                >
                    <div className="mb-2 text-sm font-semibold text-gray-700">
                        Choose an emoji
                    </div>

                    <div className="mb-3 flex flex-wrap gap-1">
                        {(Object.keys(categories) as Category[]).map((item) => (
                            <button
                                key={item}
                                type="button"
                                aria-pressed={category === item}
                                onClick={() => setCategory(item)}
                                className={`rounded-md px-2 py-1 text-xs ${
                                    category === item
                                        ? 'bg-purple-600 text-white'
                                        : 'bg-gray-100 text-gray-600'
                                }`}
                            >
                                {item}
                            </button>
                        ))}
                    </div>

                    <div className="grid grid-cols-6 gap-1">
                        {categories[category].map((emoji) => (
                            <button
                                key={emoji}
                                type="button"
                                aria-label={`Insert ${emoji}`}
                                onClick={() => {
                                    onSelect(emoji);
                                    setOpen(false);
                                }}
                                className="rounded-lg p-1 text-xl hover:bg-purple-100 focus-visible:outline focus-visible:outline-purple-500"
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
