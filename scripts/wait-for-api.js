const net = require('node:net');

const target = new URL(process.env.VITE_PROXY_TARGET || `http://127.0.0.1:${process.env.PORT || 5050}`);
const host = target.hostname;
const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
const deadline = Date.now() + 180_000;

const waitForApi = () => {
	const socket = net.createConnection({ host, port });
	socket.once('connect', () => {
		socket.destroy();
	});
	socket.once('error', () => {
		socket.destroy();
		if (Date.now() >= deadline) {
			console.error(`API server did not become available at ${host}:${port} within 3 minutes.`);
			process.exitCode = 1;
			return;
		}
		setTimeout(waitForApi, 250);
	});
};

waitForApi();
