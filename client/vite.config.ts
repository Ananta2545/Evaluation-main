import { createLogger, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from "node:path";

// In development the app talks to the server through this proxy, so there is nothing to configure.
const server = process.env.VITE_PROXY_TARGET || 'http://127.0.0.1:5050';

const isConnRefused = (err: unknown): boolean => {
	if (!err || typeof err !== 'object') return false;
	const e = err as { code?: string; errors?: unknown[] };
	if (e.code === 'ECONNREFUSED') return true;
	return Array.isArray(e.errors) && e.errors.length > 0 && e.errors.every(isConnRefused);
};

const devLogger = createLogger();
const logError = devLogger.error.bind(devLogger);
devLogger.error = (msg, options) => {
	// Suppress transient ECONNREFUSED proxy logs while the backend is still starting up (e.g. connecting to MongoDB)
	if (msg.includes('proxy error') && isConnRefused(options?.error)) return;
	logError(msg, options);
};

export default defineConfig({
	plugins: [react()],
	customLogger: devLogger,
	resolve: { alias: { "~": path.resolve(__dirname, "src") } },
	server: {
		port: 5173,
		proxy: {
			'/api': server,
			'/uploads': server,
			'/socket.io': { target: server, ws: true, changeOrigin: true },
		},
	},
});
