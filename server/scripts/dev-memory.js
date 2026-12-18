// Runs the server on a throw-away in-memory MongoDB and Redis, already seeded: no database to install.
// Data is lost when you stop it. Use a real MongoDB and Redis (see README) for anything you want to keep.
//   npm run dev:memory
const path = require('path');
const { execFileSync } = require('child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { RedisMemoryServer } = require('redis-memory-server');

(async () => {
	const [mongod, redis] = await Promise.all([MongoMemoryServer.create(), new RedisMemoryServer()]);
	process.env.MONGO_URI = mongod.getUri('vedaz-chat');
	const [host, port] = await Promise.all([redis.getHost(), redis.getPort()]);
	process.env.REDIS_URL = `redis://${host}:${port}`;
	execFileSync(process.execPath, [path.join(__dirname, 'seed.js')], { stdio: 'inherit', env: process.env });
	require('../src/index.js');
	const stop = async () => {
		await Promise.allSettled([mongod.stop(), redis.stop()]);
		process.exit(0);
	};
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);
})();
