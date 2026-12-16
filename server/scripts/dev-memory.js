// Runs the server on a throw-away in-memory MongoDB with demo users and a 500-message history.
// Data is lost when you stop it. Use a real MongoDB (see README) for anything you want to keep.
//   npm run dev:memory
const path = require('path');
const { execFileSync } = require('child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');

(async () => {
	const mongod = await MongoMemoryServer.create();
	process.env.MONGO_URI = mongod.getUri('vedaz-chat');
	for (const script of ['seed.js', 'seed-demo-history.js']) {
		execFileSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit', env: process.env });
	}
	require('../src/index.js');
	const stop = async () => {
		await mongod.stop();
		process.exit(0);
	};
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);
})();
