import { useEffect, useRef, useState } from "react";
import { MdInsertEmoticon } from "react-icons/md";
import { Button } from "~/components/ui/button";
import { composerIconClass } from "~/components/chat-composer";

const EMOJI_CATEGORIES = [
  {
    id: "smileys",
    label: "Smileys",
    emojis: ["😀", "😃", "😄", "😁", "😅", "😂", "😊", "🙂", "😉", "😍", "😘", "😋", "😎", "🤔", "😢", "😭", "😡", "😴"],
  },
  {
    id: "gestures",
    label: "Gestures",
    emojis: ["👍", "👎", "👏", "🙏", "🤝", "👋", "✌️", "🤞", "💪", "👌"],
  },
  {
    id: "hearts",
    label: "Hearts",
    emojis: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "💔", "💕", "💖"],
  },
  {
    id: "celebration",
    label: "Celebrate",
    emojis: ["🎉", "🎊", "🔥", "⭐", "✨", "💯", "🥳", "🎈"],
  },
  {
    id: "objects",
    label: "Objects",
    emojis: ["📎", "📷", "🎵", "✅", "❓", "💡", "📌", "☕"],
  },
] as const;

type EmojiPickerProps = {
  onSelect: (emoji: string) => void;
  disabled?: boolean;
};

export const EmojiPicker = ({ onSelect, disabled }: EmojiPickerProps) => {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<(typeof EMOJI_CATEGORIES)[number]["id"]>("smileys");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && rootRef.current && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const active = EMOJI_CATEGORIES.find((category) => category.id === activeCategory) ?? EMOJI_CATEGORIES[0];

  return (
    <div className="relative" ref={rootRef}>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        aria-label="Open emoji picker"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Emoji"
        disabled={disabled}
        className={composerIconClass}
        onClick={() => setOpen((value) => !value)}
      >
        <MdInsertEmoticon />
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="Emoji picker"
          className="absolute bottom-12 left-0 z-30 w-72 rounded-xl border border-gray-200 bg-white p-2 shadow-lg"
        >
          <div className="mb-2 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-300 [&::-webkit-scrollbar-track]:bg-transparent">
            {EMOJI_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-label={category.label}
                aria-pressed={activeCategory === category.id}
                onClick={() => setActiveCategory(category.id)}
                className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  activeCategory === category.id
                    ? "bg-purple-100 text-purple-800"
                    : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                {category.label}
              </button>
            ))}
          </div>

          <div className="grid max-h-32 grid-cols-8 gap-1 overflow-y-auto pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-300 [&::-webkit-scrollbar-track]:bg-transparent">
            {active.emojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`Insert emoji ${emoji}`}
                className="flex h-8 w-8 items-center justify-center rounded-md text-lg hover:bg-purple-50 focus:bg-purple-50 focus:outline-none focus:ring-2 focus:ring-purple-300"
                onClick={() => {
                  onSelect(emoji);
                  setOpen(false);
                }}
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
