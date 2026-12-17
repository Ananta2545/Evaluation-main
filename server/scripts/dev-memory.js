// Runs the server on a throw-away in-memory MongoDB, already seeded: no database to install.
// Data is lost when you stop it. Use a real MongoDB (see README) for anything you want to keep.
//   npm run dev:memory
const path = require('path');
const { execFile } = require('child_process');
const { MongoMemoryServer } = require('mongodb-memory-server');

const seed = () =>
	new Promise((resolve, reject) => {
		execFile(process.execPath, [path.join(__dirname, 'seed.js')], { stdio: 'inherit', env: process.env }, (err) => (err ? reject(err) : resolve()));
	});

(async () => {
	const mongod = await MongoMemoryServer.create();
	process.env.MONGO_URI = mongod.getUri('vedaz-chat');
	await seed();
	require('../src/index.js');
	const stop = async () => {
		await mongod.stop();
		process.exit(0);
	};
	process.on('SIGINT', stop);
	process.on('SIGTERM', stop);
})().catch((e) => {
	console.error(e);
	process.exit(1);
});
