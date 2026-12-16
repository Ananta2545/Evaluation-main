const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const env = require('./config/env');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const LEGACY_UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

const createApp = () => {
	const app = express();
	app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
	app.use(cors({ origin: env.clientOrigins, credentials: true }));
	app.use(express.json({ limit: '100kb' }));
	// Legacy local uploads (if any remain from before Cloudinary migration): never let a browser guess a type and run it
	app.use('/uploads', express.static(LEGACY_UPLOAD_DIR, { setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
	app.use('/api', routes);
	app.use(notFound);
	app.use(errorHandler);
	return app;
};

module.exports = createApp;
