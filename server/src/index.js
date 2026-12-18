const http = require('http');
const mongoose = require('mongoose');
const env = require('./config/env');
const connectDB = require('./config/db');
const createApp = require('./app');
const setupSocket = require('./socket');

const start = async () => {
	await connectDB();
	const server = http.createServer(createApp());
	const io = await setupSocket(server);
	await new Promise((resolve) => server.listen(env.port, resolve));
	console.log(`[server] listening on http://localhost:${env.port}`);

	let shuttingDown = false;
	const shutdown = async (signal) => {
		if (shuttingDown) return;
		shuttingDown = true;
		console.log(`[server] ${signal} received, shutting down gracefully...`);
		try {
			await io.shutdown();
			await mongoose.disconnect();
			process.exit(0);
		} catch (err) {
			console.error('[server] graceful shutdown error:', err.message);
			process.exit(1);
		}
	};

	process.once('SIGINT', () => shutdown('SIGINT'));
	process.once('SIGTERM', () => shutdown('SIGTERM'));
	if (process.send) {
		process.on('message', (msg) => {
			if (msg === 'shutdown') shutdown('IPC');
		});
	}
};

start().catch((err) => {
	console.error('[server] failed to start:', err.message);
	process.exit(1);
});
