const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const HttpError = require('../utils/httpError');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const MAX_FILES = 6;
const MAX_BYTES = 20 * 1024 * 1024;

// Anything that a browser would run (html, svg, js) is not allowed: files are served from this origin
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

const storage = multer.diskStorage({
	destination: UPLOAD_DIR,
	// Random name, original extension (letters/digits only): the original name is kept in the database
	filename: (_req, file, cb) => {
		const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
		cb(null, `${crypto.randomUUID()}${ext}`);
	},
});

const attachmentUpload = multer({
	storage,
	limits: { fileSize: MAX_BYTES, files: MAX_FILES },
	fileFilter: (_req, file, cb) => (KIND_BY_MIME(file.mimetype) ? cb(null, true) : cb(new HttpError(400, `"${file.originalname}": this type of file can't be sent`))),
}).array('files', MAX_FILES);

/** Removes the files of these attachments from disk. A file that is already gone is fine; other problems are only logged. */
const removeUploads = (attachments = []) =>
	Promise.all(
		attachments.map(async ({ url }) => {
			try {
				// basename: whatever the url says, only a file inside UPLOAD_DIR can be removed
				await fs.unlink(path.join(UPLOAD_DIR, path.basename(url)));
			} catch (err) {
				if (err.code !== 'ENOENT') console.error('[uploads] could not remove a file:', err.message);
			}
		})
	);

module.exports = { attachmentUpload, kindOfMime: (m) => KIND_BY_MIME(m) || 'file', removeUploads, UPLOAD_DIR };
