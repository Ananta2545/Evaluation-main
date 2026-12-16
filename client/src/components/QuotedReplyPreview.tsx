import { Ban, FileText, Image as ImageIcon, Mic, Video, X } from 'lucide-react';
import { fileUrl } from '~/lib/api';
import type { Attachment, ReplyPreview } from '~/types';
import { fileFormat } from '~/utils/files';

interface QuotedReplyPreviewProps {
	reply: ReplyPreview;
	senderLabel: string;
	variant: 'composer' | 'bubble';
	isOwnBubble?: boolean;
	onClick?: () => void;
	onCancel?: () => void;
}

const attachmentMeta = (attachments: Attachment[] = []) => {
	if (!attachments.length) return null;
	const first = attachments[0]!;
	const fmt = fileFormat(first.url, first.kind);
	const extra = attachments.length > 1 ? ` (+${attachments.length - 1})` : '';

	switch (fmt) {
		case 'image':
			return {
				icon: <ImageIcon size={13} className='shrink-0' />,
				label: `Photo${extra}`,
				thumbnail: fileUrl(first.url),
				alt: first.name || 'Photo',
			};
		case 'video':
			return {
				icon: <Video size={13} className='shrink-0' />,
				label: `Video${extra}`,
				thumbnail: null,
				alt: first.name || 'Video',
			};
		case 'audio':
			return {
				icon: <Mic size={13} className='shrink-0' />,
				label: `Voice message${extra}`,
				thumbnail: null,
				alt: 'Voice message',
			};
		default:
			return {
				icon: <FileText size={13} className='shrink-0' />,
				label: `${first.name || 'Document'}${extra}`,
				thumbnail: null,
				alt: first.name || 'Document',
			};
	}
};

/** Compact quoted message preview used both above the composer and inside message bubbles. */
export const QuotedReplyPreview = ({ reply, senderLabel, variant, isOwnBubble = false, onClick, onCancel }: QuotedReplyPreviewProps) => {
	const isComposer = variant === 'composer';
	const isDeleted = Boolean(reply.deleted);
	const text = (reply.content || '').trim();
	const media = isDeleted ? null : attachmentMeta(reply.attachments);

	const body = (
		<div className='flex min-w-0 flex-1 items-center justify-between gap-2.5'>
			<div className='min-w-0 flex-1'>
				{isDeleted ? (
					<p className='flex items-center gap-1.5 text-xs italic text-gray-500'>
						<Ban size={12} className='shrink-0' />
						<span>Message deleted</span>
					</p>
				) : (
					<>
						<p className='truncate text-xs font-semibold text-[#641368]'>{isComposer ? `Replying to ${senderLabel}` : senderLabel}</p>
						{text ? (
							<p className='mt-0.5 line-clamp-2 text-xs leading-snug text-gray-700 [overflow-wrap:anywhere]'>{text}</p>
						) : null}
						{media ? (
							<p className={`mt-0.5 flex items-center gap-1 truncate text-xs ${text ? 'text-gray-500' : 'text-gray-700'}`}>
								{media.icon}
								<span className='truncate'>{media.label}</span>
							</p>
						) : null}
					</>
				)}
			</div>
			{media?.thumbnail && (
				<img
					src={media.thumbnail}
					alt={media.alt}
					className='h-10 w-10 shrink-0 rounded-md object-cover'
				/>
			)}
		</div>
	);

	if (isComposer) {
		return (
			<div className='mb-2 flex items-center gap-2 rounded-xl border border-purple-100 border-l-4 border-l-[#641368] bg-purple-50/70 px-3 py-2'>
				{body}
				<button
					type='button'
					onClick={onCancel}
					aria-label='Cancel reply'
					title='Cancel reply'
					className='flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-purple-100 hover:text-gray-800'
				>
					<X size={16} />
				</button>
			</div>
		);
	}

	const bubbleCardClass = `mb-2 flex w-full min-w-[140px] items-center rounded-lg border-l-4 border-l-[#641368] px-2.5 py-1.5 text-left ${
		isOwnBubble ? 'bg-black/[0.06] hover:bg-black/[0.10]' : 'bg-purple-50/80 hover:bg-purple-100/70'
	}`;

	if (isDeleted || !onClick) {
		return <div className={`${bubbleCardClass} cursor-default hover:bg-inherit`}>{body}</div>;
	}

	return (
		<button
			type='button'
			onClick={onClick}
			aria-label={`Jump to replied message from ${senderLabel}`}
			className={`${bubbleCardClass} cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#641368]/60`}
		>
			{body}
		</button>
	);
};
