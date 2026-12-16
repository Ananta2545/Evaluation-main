const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { v2: cloudinary } = require('cloudinary');
const multer = require('multer');
const env = require('../config/env');
const HttpError = require('../utils/httpError');

const MAX_FILES = 6;
const MAX_BYTES = 20 * 1024 * 1024;
const CLOUDINARY_FOLDER = 'vedaz-chat/attachments';

// Anything that a browser would run (html, svg, js) is not allowed
const KIND_BY_MIME = (mime = '') =>
	mime.startsWith('image/') && mime !== 'image/svg+xml'
		? 'image'
		: mime.startsWith('video/')
		? 'video'
		: mime.startsWith('audio/')
		? 'audio'
		: ['application/pdf', 'text/plain', 'application/zip', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(mime)
		? 'file'
		: null;

const storage = multer.memoryStorage();

const attachmentUpload = multer({
	storage,
	limits: { fileSize: MAX_BYTES, files: MAX_FILES },
	fileFilter: (_req, file, cb) => (KIND_BY_MIME(file.mimetype) ? cb(null, true) : cb(new HttpError(400, `"${file.originalname}": this type of file can't be sent`))),
}).array('files', MAX_FILES);

const getCloudinaryCredentials = () => ({
	cloud_name: String(process.env.CLOUDINARY_CLOUD_NAME ?? env.cloudinary.cloudName).trim(),
	api_key: String(process.env.CLOUDINARY_API_KEY ?? env.cloudinary.apiKey).trim(),
	api_secret: String(process.env.CLOUDINARY_API_SECRET ?? env.cloudinary.apiSecret).trim(),
});

const configureCloudinary = () => {
	const creds = getCloudinaryCredentials();
	if (creds.cloud_name && creds.api_key && creds.api_secret) {
		cloudinary.config({ ...creds, secure: true });
	}
	return creds;
};

const getCloudinaryDiagnostics = () => {
	const creds = getCloudinaryCredentials();
	return {
		cloudName: creds.cloud_name || null,
		hasCloudName: Boolean(creds.cloud_name),
		hasApiKey: Boolean(creds.api_key),
		hasApiSecret: Boolean(creds.api_secret),
		hasCloudinaryUrl: Boolean(process.env.CLOUDINARY_URL),
	};
};

// Initialize Cloudinary once at module load if credentials are present
configureCloudinary();

const resourceTypeFor = (kind) => (kind === 'image' ? 'image' : kind === 'video' || kind === 'audio' ? 'video' : 'raw');

/** Uploads a single in-memory Multer file to Cloudinary and returns its permanent secure URL and metadata. */
const uploadToCloudinary = async (file) => {
	const creds = configureCloudinary();
	if (!creds.cloud_name || !creds.api_key || !creds.api_secret) {
		throw new HttpError(500, 'Attachment storage is not configured');
	}
	if (!file?.buffer || file.buffer.length === 0) {
		throw new HttpError(400, `"${file?.originalname || 'File'}": file is empty`);
	}

	const kind = KIND_BY_MIME(file.mimetype) || 'file';
	const resourceType = resourceTypeFor(kind);
	const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
	const publicId = resourceType === 'raw' ? `${crypto.randomUUID()}${ext}` : crypto.randomUUID();

	const result = await new Promise((resolve, reject) => {
		const stream = cloudinary.uploader.upload_stream(
			{
				folder: CLOUDINARY_FOLDER,
				resource_type: resourceType,
				public_id: publicId,
			},
			(err, uploadResult) => {
				if (err) return reject(err);
				if (!uploadResult?.secure_url) return reject(new Error('Missing secure_url from Cloudinary'));
				resolve(uploadResult);
			}
		);
		stream.on('error', reject);
		Readable.from(file.buffer).on('error', reject).pipe(stream);
	});

	return {
		url: result.secure_url,
		name: file.originalname,
		kind,
		mimetype: file.mimetype,
		size: file.size,
		publicId: result.public_id,
		resourceType: result.resource_type || resourceType,
	};
};

const destroyFromCloudinary = async (publicId, resourceType = 'image') => {
	if (!publicId) return;
	const creds = configureCloudinary();
	if (!creds.cloud_name || !creds.api_key || !creds.api_secret) return;
	await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(() => {});
};

module.exports = {
	attachmentUpload,
	kindOfMime: (m) => KIND_BY_MIME(m) || 'file',
	uploadToCloudinary,
	destroyFromCloudinary,
	getCloudinaryDiagnostics,
};
