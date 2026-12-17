import { useEffect, useRef, useState } from 'react';
import { MdAdd, MdClose, MdSend } from 'react-icons/md';
import { Button } from '~/components/ui/button';
import { composerActionClass } from '~/components/chat-composer';

export interface StagedImage {
	id: string;
	file: File;
	preview: string;
}

interface ImagePreviewModalProps {
	images: StagedImage[];
	maxImages: number;
	caption: string;
	onCaptionChange: (value: string) => void;
	onAddMore: (files: File[]) => void;
	onRemove: (id: string) => void;
	onClose: () => void;
	onSend: () => void;
}

export const ImagePreviewModal = ({
	images,
	maxImages,
	caption,
	onCaptionChange,
	onAddMore,
	onRemove,
	onClose,
	onSend,
}: ImagePreviewModalProps) => {
	const [activeIndex, setActiveIndex] = useState(0);
	const addMoreInputRef = useRef<HTMLInputElement>(null);
	const captionInputRef = useRef<HTMLInputElement>(null);

	// Keep activeIndex valid when images are removed
	useEffect(() => {
		if (images.length === 0) return;
		if (activeIndex >= images.length) {
			setActiveIndex(images.length - 1);
		}
	}, [images.length, activeIndex]);

	// Focus caption input when modal opens and allow Escape to close
	useEffect(() => {
		if (images.length === 0) return;
		captionInputRef.current?.focus();
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		window.addEventListener('keydown', handleKeyDown);
		return () => window.removeEventListener('keydown', handleKeyDown);
	}, [images.length, onClose]);

	if (images.length === 0) return null;

	const current = images[Math.min(activeIndex, images.length - 1)];

	return (
		<div
			role='dialog'
			aria-modal='true'
			aria-label='Image preview'
			className='fixed inset-0 z-50 flex flex-col bg-gray-950/95 text-white backdrop-blur-sm'
		>
			{/* Top bar */}
			<div className='flex items-center justify-between px-4 py-3'>
				<Button
					type='button'
					variant='ghost'
					size='icon'
					aria-label='Close image preview'
					onClick={onClose}
					className='rounded-full text-white hover:bg-white/10 hover:text-white'
				>
					<MdClose size={24} />
				</Button>
				<span className='text-sm font-medium text-gray-300'>
					{images.length > 1 ? `${Math.min(activeIndex + 1, images.length)} of ${images.length}` : current.file.name}
				</span>
				<div className='w-10' />
			</div>

			{/* Main large preview */}
			<div className='flex min-h-0 flex-1 items-center justify-center px-4 py-2'>
				<img
					src={current.preview}
					alt={current.file.name || 'Selected preview'}
					className='max-h-full max-w-full rounded-lg object-contain shadow-2xl'
				/>
			</div>

			{/* Bottom controls: caption + thumbnails + add/remove + send */}
			<div className='mx-auto w-full max-w-2xl space-y-3 px-4 pb-5 pt-2'>
				{/* Caption bar */}
				<div className='flex items-center gap-2'>
					<input
						ref={captionInputRef}
						type='text'
						value={caption}
						maxLength={4000}
						onChange={(e) => onCaptionChange(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Enter' && !e.shiftKey) {
								e.preventDefault();
								onSend();
							}
						}}
						placeholder='Add a caption...'
						aria-label='Image caption'
						className='h-11 min-w-0 flex-1 rounded-full border border-white/20 bg-white/10 px-4 text-sm text-white placeholder:text-gray-400 outline-none focus:border-purple-400 focus:bg-white/15'
					/>
					<Button
						type='button'
						aria-label='Send images'
						title='Send'
						onClick={onSend}
						className={composerActionClass}
					>
						<MdSend className='ml-0.5' />
					</Button>
				</div>

				{/* Thumbnail strip + Add more */}
				<div className='flex items-center justify-center gap-2 overflow-x-auto py-1'>
					{images.map((item, idx) => {
						const isActive = idx === activeIndex;
						return (
							<div
								key={item.id}
								onClick={() => setActiveIndex(idx)}
								className={`group relative h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2 transition-all ${
									isActive ? 'scale-105 border-purple-400 shadow-md' : 'border-transparent opacity-70 hover:opacity-100'
								}`}
							>
								<img src={item.preview} alt={item.file.name || `Image ${idx + 1}`} className='h-full w-full object-cover' />
								<button
									type='button'
									aria-label={`Remove ${item.file.name || 'image'}`}
									onClick={(e) => {
										e.stopPropagation();
										onRemove(item.id);
									}}
									className='absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white hover:bg-red-600'
								>
									<MdClose size={13} />
								</button>
							</div>
						);
					})}

					{images.length < maxImages && (
						<>
							<input
								ref={addMoreInputRef}
								type='file'
								multiple
								accept='image/png, image/jpeg, image/jpg, image/gif, image/webp'
								className='hidden'
								onChange={(e) => {
									const picked = e.target.files ? Array.from(e.target.files) : [];
									e.target.value = '';
									if (picked.length) {
										onAddMore(picked);
										setActiveIndex(images.length);
									}
								}}
							/>
							<button
								type='button'
								aria-label='Add more images'
								title='Add more images'
								onClick={() => addMoreInputRef.current?.click()}
								className='flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border-2 border-dashed border-white/30 bg-white/5 text-white transition-colors hover:border-purple-400 hover:bg-white/10'
							>
								<MdAdd size={24} />
							</button>
						</>
					)}
				</div>
			</div>
		</div>
	);
};