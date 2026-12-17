import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

interface PhotoPreviewProps {
    images: File[];
    onClose: () => void;
    onImagesChange: (images: File[]) => void;
}

export function PhotoPreview({ images, onClose, onImagesChange }: PhotoPreviewProps) {
    const [previewUrls, setPreviewUrls] = useState<string[]>([]);
    const [activeIndex, setActiveIndex] = useState(0);
    const [selectionMode, setSelectionMode] = useState(false);
    const [selectedIndexes, setSelectedIndexes] = useState<number[]>([]);

    const fileInputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        const urls = images.map((image) =>
            URL.createObjectURL(image)
        );
        setPreviewUrls(urls);
        return () => {
            urls.forEach((url) =>
                URL.revokeObjectURL(url)
            );
        };
    }, [images]);

    const removeImage = () => {
        const updatedImages = images.filter( (_, index) => index !== activeIndex );
        if(updatedImages.length === 0) {
            onClose();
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
            onClose();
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

    return (
        <Dialog open={true} onOpenChange={(open) => {
            if (!open) onClose();
        }}>
            <DialogContent
                aria-describedby={undefined}
                className="w-[95vw] max-w-2xl rounded-2xl bg-white p-5"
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
                <div className="relative flex h-[45dvh] items-center justify-center overflow-hidden rounded-xl bg-[#F7F3FA]">

                    {previewUrls[activeIndex] && (
                        <img
                            src={previewUrls[activeIndex]}
                            alt={images[activeIndex]?.name}
                            className="h-full w-full object-contain"
                        />
                    )}

                    {/* Remove image button */}
                    {!selectionMode && (
                    <button
                        type="button"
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
                <div className="flex min-w-0 flex-nowrap items-center
                                gap-3 overflow-x-auto p-2">
                    {previewUrls.map((url, index) => {
                        const isSelected = selectedIndexes.includes(index);
                        return (
                            <button
                                key={url}
                                type="button"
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
                                <img src={url} alt="" className="h-full w-full object-cover"/>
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
                    <div className="flex justify-end">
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
            </DialogContent>
        </Dialog>
    );
}

export default PhotoPreview;
