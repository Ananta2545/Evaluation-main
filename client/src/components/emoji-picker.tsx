
import { useEffect, useRef, useState } from 'react';
import { MdEmojiEmotions } from 'react-icons/md';

const emojiCategories = {
  Smileys: ['😀', '😂', '🥹', '😍', '😊', '😎', '😭', '😘', '🤔', '😴', '🥳', '🙌'],
  Gestures: ['👍', '👎', '👏', '🙏', '💪', '🤝', '👋', '❤️', '💯', '🔥', '✨', '🎉'],
  Animals: ['🐶', '🐱', '🐼', '🦁', '🐸', '🐵', '🦋', '🐻'],
  Food: ['🍕', '🍔', '🍟', '🍕', '🍩', '🍎', '🍉', '☕'],
};

type EmojiCategory = keyof typeof emojiCategories;

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
}

export const EmojiPicker = ({ onSelect }: EmojiPickerProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeCategory, setActiveCategory] =
    useState<EmojiCategory>('Smileys');
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (event: PointerEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('pointerdown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  return (
    <div ref={pickerRef} className='relative'>
      <button
        type='button'
        aria-label='Open emoji picker'
        aria-expanded={isOpen}
        aria-controls='emoji-picker-panel'
        title='Choose an emoji'
        onClick={() => setIsOpen((open) => !open)}
        className='flex h-10 w-10 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-purple-700'
      >
        <MdEmojiEmotions size={22} />
      </button>

      {isOpen && (
        <div
          id='emoji-picker-panel'
          role='dialog'
          aria-label='Emoji picker'
          className='absolute bottom-full left-0 z-50 mb-2 w-64 rounded-xl border border-gray-200 bg-white p-3 shadow-xl'
        >
          <div className='mb-3 flex flex-wrap gap-1'>
            {(Object.keys(emojiCategories) as EmojiCategory[]).map(
              (category) => (
                <button
                  key={category}
                  type='button'
                  aria-pressed={activeCategory === category}
                  onClick={() => setActiveCategory(category)}
                  className={`rounded-lg px-2 py-1 text-xs ${
                    activeCategory === category
                      ? 'bg-purple-100 font-semibold text-purple-700'
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {category}
                </button>
              ),
            )}
          </div>

          <div className='grid grid-cols-6 gap-1'>
            {emojiCategories[activeCategory].map((emoji, index) => (
              <button
                key={`${emoji}-${index}`}
                type='button'
                aria-label={`Insert ${emoji}`}
                onClick={() => {
                  onSelect(emoji);
                  setIsOpen(false);
                }}
                className='flex h-9 w-9 items-center justify-center rounded-lg text-xl hover:bg-purple-100 focus:bg-purple-100 focus:outline-none'
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
