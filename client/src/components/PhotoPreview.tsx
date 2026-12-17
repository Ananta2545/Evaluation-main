import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Check, Send, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

type Preview = { url: string; status: 'loading' | 'ready' | 'error' };

interface PhotoPreviewProps {
    images: File[];
    onClose: () => void;
    onImagesChange: (images: File[]) => void;
    onSend: (images: File[], caption: string) => Promise<boolean>;
}

export function PhotoPreview({ images, onClose, onImagesChange, onSend }: PhotoPreviewProps) {
    const cache = useRef(new Map<File, Preview>());
    const [previews, setPreviews] = useState(new Map<File, Preview>());
    const ready = images.every(file => previews.get(file)?.status === 'ready');
    const [activeIndex, setActiveIndex] = useState(0);
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);
    const [caption, setCaption] = useState('');
    const [open, setOpen] = useState(true);
    const [isSending, setIsSending] = useState(false);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const sendingRef = useRef(false);

    // Keep existing URLs stable when the user edits the selection.
    useEffect(() => {
        const entries = cache.current;
        for (const [file, preview] of entries) {
            if (!images.includes(file)) {
                URL.revokeObjectURL(preview.url);
                entries.delete(file);
            }
        }
        for (const file of images) {
            if (entries.has(file)) continue;
            const url = URL.createObjectURL(file);
            entries.set(file, { url, status: 'loading' });
            const image = new Image();
            image.src = url;
            const finish = (status: Preview['status']) => {
                if (entries.get(file)?.url !== url) return;
                entries.set(file, { url, status });
                setPreviews(new Map(entries));
            };
            // Give small files a brief skeleton too, without delaying larger ones.
            const delay = new Promise(resolve => setTimeout(resolve, 220));
            Promise.all([image.decode(), delay]).then(() => finish('ready'), () => finish('error'));
        }
        setPreviews(new Map(entries));
    }, [images]);

    useEffect(() => {
        const entries = cache.current;
        return () => {
            entries.forEach(({ url }) => URL.revokeObjectURL(url));
            entries.clear();
        };
    }, []);

    const current = previews.get(images[activeIndex]);
    const loading = !current || current.status === 'loading';

    const removeImage = () => {
        const updatedImages = images.filter( (_, index) => index !== activeIndex );
        if(updatedImages.length === 0) {
            setOpen(false);
            return;
        }
        setActiveIndex(
            Math.min(activeIndex, updatedImages.length - 1)
        );
        onImagesChange(updatedImages);
    }

    const addImages = (
        event: React.ChangeEvent<HTMLInputElement>
    ) => {
        const newImages = Array.from(event.target.files || []);
        event.target.value = '';
        if(newImages.length === 0) return;
        const remainingSlots = 5 - images.length;
        if(newImages.length > remainingSlots ) {
            toast.error(
                'You can only send upto 5 images at a time'
            );
        }
        const allowedImages = newImages.slice(0, remainingSlots);
        if(allowedImages.length === 0) return;
        const updatedImages = [...images, ...allowedImages];
        setActiveIndex(images.length);
        onImagesChange(updatedImages);
    }

    const toggleSelection = (index: number) => {
        setSelectedIndexes((prev) =>
            prev.includes(index)
                ? prev.filter((i) => i !== index)
                : [...prev, index]
        );
    };

    const cancelSelection = () => {
        setSelectionMode(false);
        setSelectedIndexes([]);
    };

    const removeSelectedImages = () => {
        if (selectedIndexes.length === 0) return;

        const updatedImages = images.filter(
            (_, index) => !selectedIndexes.includes(index)
        );

        if (updatedImages.length === 0) {
            setOpen(false);
            return;
        }

        const currentImage = images[activeIndex];
        const newIndex = updatedImages.indexOf(currentImage);

        setActiveIndex(
            newIndex >= 0
                ? newIndex
                : Math.min(activeIndex, updatedImages.length - 1)
        );

        onImagesChange(updatedImages);
        cancelSelection();
    };

    const handleSend = async () => {
        if (
            !ready ||
            sendingRef.current ||
            selectionMode
        ) return;

        sendingRef.current = true;
        setIsSending(true);

        try {
            const success = await onSend(images, caption.trim());

            if (success) {
                setOpen(false);
            }
        } catch {
            toast.error('Unable to send images. Please try again.');
        } finally {
            sendingRef.current = false;
            setIsSending(false);
        }
    };

    return (
        <Dialog open={open} onOpenChange={(open) => {
            if (!open && !sendingRef.current) { setOpen(false); }
        }}>
            <DialogContent
                onCloseAutoFocus={onClose}
                aria-describedby={undefined}
                className="photo-dialog max-h-[95dvh] w-[95vw] max-w-2xl
                    rounded-2xl overflow-y-auto bg-white p-3 gap-3 sm:p-5 sm:gap-4"
            >
                <div className="flex items-center justify-between pr-8">
                    <DialogTitle className="text-lg font-semibold text-[#641368]">
                        {selectionMode
                            ? `${selectedIndexes.length} Selected`
                            : 'Preview Photos'}
                    </DialogTitle>

                    {images.length > 1 && (
                        <button
                            type="button"
                            disabled={isSending}
                            onClick={() => {
                                if (selectionMode) {
                                    cancelSelection();
                                } else {
                                    setSelectionMode(true);
                                }
                            }}
                            className="rounded-lg bg-purple-50 px-4 py-2
                                    text-sm font-medium text-[#641368]
                                    transition-colors hover:bg-purple-100"
                        >
                            {selectionMode ? 'Cancel' : 'Select'}
                        </button>
                    )}
                </div>
                {/* Main image */}
                <div className="photo-stage relative flex h-[45dvh] items-center justify-center overflow-hidden rounded-xl bg-[#F7F3FA]">

                    {loading && (
                        <div role="status" aria-label="Loading photo" className="absolute inset-0 bg-purple-100 motion-safe:animate-pulse" />
                    )}
                    {current?.status === 'error' && <p role="alert">Unable to preview this photo. Please remove it.</p>}
                    {images.map((file, index) => (
                        previews.has(file) &&
                        <img
                            key={previews.get(file)?.url}
                            src={previews.get(file)?.url}
                            alt={images[index]?.name}
                            aria-hidden={index !== activeIndex}
                            className={`absolute inset-0 h-full w-full object-contain motion-safe:transition-opacity duration-200 ease-out ${
                                index === activeIndex && current?.status === 'ready' ? 'opacity-100' : 'pointer-events-none opacity-0'
                            }`}
                        />
                    ))}

                    {/* Remove image button */}
                    {!selectionMode && (
                    <button
                        type="button"
                        disabled={isSending}
                        onClick={removeImage}
                        aria-label="Remove selected image"
                        title="Remove image"
                        className="absolute right-3 top-3 flex h-10 w-10
                        items-center justify-center rounded-full
                        bg-black/60 text-white transition-colors
                        hover:bg-red-600"
                    >
                        <Trash2 size={19} />
                    </button>
                    )}
                    {/* Image counter */}
                    <div className="absolute left-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm text-white">
                        {activeIndex + 1} / {images.length}
                    </div>
                </div>
                {/* Image thumbnails */}
                <div className="photo-strip flex min-w-0 flex-nowrap items-center
                                gap-2 overflow-x-auto p-1">
                    {images.map((file, index) => {
                        const preview = previews.get(file);
                        const pending = !preview || preview.status === 'loading';
                        const isSelected = selectedIndexes.includes(index);
                        return (
                            <button
                                key={preview?.url ?? index}
                                aria-busy={pending}
                                type="button"
                                disabled={isSending}
                                onClick={() => {
                                    if (selectionMode) {
                                        toggleSelection(index);
                                    } else {
                                        setActiveIndex(index);
                                    }
                                }}
                                aria-label={
                                    selectionMode
                                        ? `Select image ${index + 1}`
                                        : `Preview image ${index + 1}`
                                }
                                aria-pressed={
                                    selectionMode
                                        ? isSelected
                                        : activeIndex === index
                                }
                                className={`relative h-16 w-16 shrink-0
                                    overflow-hidden rounded-xl transition-all ${
                                        (selectionMode
                                            ? isSelected
                                            : activeIndex === index)
                                            ? 'ring-2 ring-[#641368] ring-offset-2'
                                            : 'opacity-70 hover:opacity-100'
                                    }`}>
                                {pending && <span className="absolute inset-0 bg-purple-200 motion-safe:animate-pulse" />}
                                {preview?.status === 'error' ? (
                                    <span className="text-xs text-red-700">Invalid</span>
                                ) : (
                                    <img src={preview?.url} alt="" className={`h-full w-full object-cover motion-safe:transition-opacity duration-200 ${pending ? 'opacity-0' : 'opacity-100'}`} />
                                )}
                                {/* Selection checkmark */}
                                {selectionMode && (
                                    <div
                                        className={`absolute right-1 top-1
                                            flex h-5 w-5 items-center
                                            justify-center rounded-full
                                            border-2 border-white ${
                                                isSelected
                                                    ? 'bg-[#641368]'
                                                    : 'bg-black/30'
                                            }`} >
                                        {isSelected && (
                                            <Check size={13} className="text-white"/>
                                        )}
                                    </div>
                                )}
                            </button>
                        );
                    })}
                    {/* Hidden file picker */}
                    <input
                        type="file"
                        ref={fileInputRef}
                        accept="image/jpeg,image/png,image/gif,image/webp"
                        multiple
                        hidden
                        onChange={addImages}
                    />
                    {/* Add more images */}
                    {!selectionMode && images.length < 5 && (
                        <button
                            type="button"
                            disabled={isSending}
                            onClick={() => fileInputRef.current?.click()}
                            aria-label="Add more images"
                            title="Add more images"
                            className="flex h-16 w-16 shrink-0 items-center
                                    justify-center rounded-xl border-2
                                    border-dashed border-purple-300
                                    bg-purple-50 text-[#641368]
                                    transition-colors hover:bg-purple-100">
                            <Plus size={24} />
                        </button>
                    )}
                </div>
                {/* Remove multiple images */}
                {selectionMode && (
                    <div className="flex items-start justify-end">
                        <button
                            type="button"
                            onClick={removeSelectedImages}
                            disabled={selectedIndexes.length === 0}
                            className="flex items-center gap-2 rounded-xl
                                    bg-red-500 px-4 py-2 text-sm
                                    font-medium text-white transition-colors
                                    hover:bg-red-600
                                    disabled:cursor-not-allowed
                                    disabled:opacity-40"
                        >
                            <Trash2 size={17} />

                            Remove selected ({selectedIndexes.length})
                        </button>
                    </div>
                )}

                {/* Caption and send section */}
                {!selectionMode && (
                    <div className="flex flex-col gap-3">
                        {/* Caption input */}
                        <textarea value={caption}
                            onChange={(event) => setCaption(event.target.value)}
                            placeholder="Add a caption..."
                            aria-label="Image caption"
                            maxLength={4000}
                            rows={2}
                            disabled={isSending}
                            className="w-full resize-none rounded-xl border
                            border-purple-200 bg-purple-50/30 px-4 py-3
                            text-base sm:text-sm text-gray-800 placeholder:text-gray-400 outline-none
                            transition-all focus:border-[#641368]
                            focus:ring-2 focus:ring-purple-100 disabled:opacity-60" />
                                {/* Bottom action bar */}
                                <div className="flex items-center justify-between gap-1">
                                    {/* Character counter */}
                                    <span
                                        className={`text-xs ${
                                            caption.length >= 3800
                                                ? 'text-red-500'
                                                : 'text-gray-400'
                                        }`}
                                    >
                                        {caption.length}/4000
                                    </span>

                                    {/* Action buttons */}
                                    <div className="flex items-center gap-1 sm:gap-3">

                                        <button
                                            type="button"
                                            onClick={() => setOpen(false)}
                                            disabled={isSending}
                                            className="rounded-xl px-2 sm:px-4 py-2
                                                    text-sm font-medium text-gray-600
                                                    transition-colors hover:bg-gray-100
                                                    disabled:opacity-50"
                                        >
                                            Cancel
                                        </button>

                                        <button
                                            type="button"
                                            onClick={handleSend}
                                            disabled={isSending || !ready}
                                            className="flex items-center gap-2
                                                    rounded-xl bg-[#641368]
                                                    px-3 sm:px-5 py-2.5 text-sm
                                                    font-semibold text-white
                                                    transition-all hover:bg-[#7a1a7e]
                                                    active:scale-95
                                                    disabled:cursor-not-allowed
                                                    disabled:opacity-60"
                                        >
                                            {isSending ? (
                                                <>
                                                    <LoaderCircle
                                                        size={18}
                                                        className="animate-spin"
                                                    />
                                                    Sending...
                                                </>
                                            ) : (
                                                <>
                                                    Send
                                                    <Send size={17} />
                                                </>
                                            )}
                                        </button>
                                    </div>
                            </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}

export default PhotoPreview;
