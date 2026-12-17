const { createClient } = require('redis');

/**
 * Creates and connects dedicated Redis publisher and subscriber clients for Socket.IO.
 * Both clients must reach the ready state before the server begins accepting socket traffic.
 */
const createRedisClients = async (redisUrl, options = {}) => {
	if (!redisUrl) throw new Error('REDIS_URL is required');

	const startupMaxRetries = options.startupMaxRetries ?? 5;
	const connectTimeout = options.connectTimeoutMs ?? 5000;
	let connectedOnce = false;

	const reconnectStrategy = (retries) => {
		if (!connectedOnce && retries >= startupMaxRetries) {
			return new Error(`Redis initial connection failed after ${retries} attempts`);
		}
		return Math.min(retries * 100, 3000);
	};

	const pubClient = createClient({
		url: redisUrl,
		socket: { reconnectStrategy, connectTimeout },
	});
	const subClient = pubClient.duplicate();

	const attachLogs = (name, client) => {
		client.on('error', (err) => {
			console.error(`[redis:${name}] error:`, err.message);
		});
		client.on('reconnecting', () => {
			console.warn(`[redis:${name}] reconnecting...`);
		});
		client.on('ready', () => {
			connectedOnce = true;
			console.log(`[redis:${name}] ready`);
		});
		client.on('end', () => {
			console.log(`[redis:${name}] connection closed`);
		});
	};

	attachLogs('pub', pubClient);
	attachLogs('sub', subClient);

	// @socket.io/redis-adapter invokes pubClient.publish and subClient.*unsubscribe without awaiting
	// the returned Promises; attach error loggers so transient Redis drops never cause unhandled rejections
	// while still propagating rejections to any caller that does await them.
	const observeRejection = (client, method, label) => {
		const original = client[method]?.bind(client);
		if (!original) return;
		client[method] = (...args) => {
			const promise = original(...args);
			if (promise && typeof promise.catch === 'function') {
				promise.catch((err) => console.error(`[redis:${label}] ${method} failed:`, err.message));
			}
			return promise;
		};
	};
	observeRejection(pubClient, 'publish', 'pub');
	observeRejection(subClient, 'pUnsubscribe', 'sub');
	observeRejection(subClient, 'unsubscribe', 'sub');

	try {
		await Promise.all([pubClient.connect(), subClient.connect()]);
		connectedOnce = true;
		return { pubClient, subClient };
	} catch (err) {
		await closeRedisClients({ pubClient, subClient });
		throw err;
	}
};

const closeClient = async (client) => {
	if (!client || !client.isOpen) return;
	try {
		if (client.isReady) {
			await Promise.race([
				client.quit(),
				new Promise((resolve) => setTimeout(resolve, 2000)),
			]);
		}
	} catch {
		// Ignore QUIT errors when shutting down a broken connection
	} finally {
		if (client.isOpen) {
			await client.disconnect().catch(() => {});
		}
	}
};

const closeRedisClients = async (clients) => {
	if (!clients) return;
	await Promise.allSettled([closeClient(clients.pubClient), closeClient(clients.subClient)]);
};

module.exports = { createRedisClients, closeRedisClients };
