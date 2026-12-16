export type FileKind = 'image' | 'video' | 'audio' | 'file';

export const MAX_ATTACHMENT_FILES = 5;
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_CAPTION_LENGTH = 4000;

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

export const isAllowedImageFile = (file: { type?: string; name?: string }) => {
	if (file.type) return file.type.startsWith('image/') && file.type !== 'image/svg+xml';
	return IMAGE_EXT_RE.test(file.name || '');
};

/** Validates picked image files against allowed types, 20 MB cap, and max batch size. */
export const validateImageFiles = (files: File[], existingCount = 0) => {
	const valid: File[] = [];
	const errors: string[] = [];
	const remaining = Math.max(0, MAX_ATTACHMENT_FILES - existingCount);

	for (const file of files) {
		if (!isAllowedImageFile(file)) {
			errors.push(`"${file.name}": unsupported image format`);
			continue;
		}
		if (file.size > MAX_ATTACHMENT_BYTES) {
			errors.push(`"${file.name}": file is too large (max 20 MB)`);
			continue;
		}
		if (valid.length < remaining) {
			valid.push(file);
		}
	}

	const overflow = files.filter((f) => isAllowedImageFile(f) && f.size <= MAX_ATTACHMENT_BYTES).length > remaining;
	return { valid, errors, overflow };
};

export const fileKindOf = (file: { type?: string }): FileKind =>
	file.type?.startsWith('image/') ? 'image' : file.type?.startsWith('video/') ? 'video' : file.type?.startsWith('audio/') ? 'audio' : 'file';

/** What kind of file an attachment is: image / video / audio / document / file */
export const fileFormat = (url = '', kind?: string) => {
	if (kind === 'image' || kind === 'video' || kind === 'audio') return kind;
	const fileExt = (url.split('?')[0].split('.').pop() || '').toLowerCase();
	if (['mp4', 'mov', 'm4v', 'ogv', 'mkv', '3gp', 'avi'].includes(fileExt)) return 'video';
	// voice notes are WebM (Chrome) or ogg/m4a
	if (['webm', 'weba', 'mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac'].includes(fileExt)) return 'audio';
	if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic'].includes(fileExt)) return 'image';
	if (fileExt === 'pdf') return 'document';
	return 'file';
};
