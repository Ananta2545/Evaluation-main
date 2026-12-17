const multer = require('multer');

const notFound = (_req, res) => res.status(404).json({ success: false, message: 'Not found' });

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, _req, res, _next) => {
	if (err instanceof multer.MulterError) {
		const maxMb = err.field === 'avatar' ? 5 : 20;
		return res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? `File is too large (max ${maxMb} MB)` : err.message });
	}
	const status = err.status || 500;
	if (status >= 500) console.error('[error]', err);
	res.status(status).json({ success: false, message: status >= 500 ? 'Internal server error' : err.message });
};

module.exports = { notFound, errorHandler };
