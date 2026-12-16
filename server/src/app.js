const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('node:path');
const fs = require('node:fs');
const env = require('./config/env');
const routes = require('./routes');
const { UPLOAD_DIR } = require('./middleware/upload');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const createApp = () => {
	const app = express();
	app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
	app.use(cors({ origin: env.clientOrigins, credentials: true }));
	app.use(express.json({ limit: '100kb' }));
	app.use('/uploads', express.static(UPLOAD_DIR, { setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
	app.use('/api', routes);
	app.use('/api', notFound);
	app.use('/uploads', notFound);
	const dist = path.resolve(__dirname, '../../client/dist');
	const index = path.join(dist, 'index.html');
	if (env.isProd && fs.existsSync(index)) {
		app.use(express.static(dist));
		app.get('*', (req, res, next) => {
			if (!req.accepts('html') || path.extname(req.path) || req.path.startsWith('/socket.io')) return next();
			res.setHeader('Cache-Control', 'no-cache');
			res.sendFile(index);
		});
	}
	app.use(notFound);
	app.use(errorHandler);
	return app;
};

module.exports = createApp;
