const http = require('http');
const { Writable } = require('stream');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { io: connect } = require('socket.io-client');
const { v2: cloudinary } = require('cloudinary');
const createApp = require('../src/app');
const setupSocket = require('../src/socket');

// Boots the whole server on a throw-away in-memory MongoDB and a random port (with mocked Cloudinary storage)
const startTestServer = async () => {
	process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
	process.env.CLOUDINARY_API_KEY = 'test-key';
	process.env.CLOUDINARY_API_SECRET = 'test-secret';

	const cloudinaryUploads = [];
	const cloudinaryDestroys = [];
	const origUploadStream = cloudinary.uploader.upload_stream;
	const origDestroy = cloudinary.uploader.destroy;
	let nextUploadError = null;
	let failOnUploadCall = null;
	let uploadCallCount = 0;

	cloudinary.uploader.upload_stream = (options, cb) => {
		uploadCallCount += 1;
		const callNumber = uploadCallCount;
		const chunks = [];
		const stream = new Writable({
			write(chunk, _enc, next) {
				chunks.push(chunk);
				next();
			},
			final(next) {
				next();
			},
		});
		stream.on('finish', () => {
			if (nextUploadError) {
				const err = nextUploadError;
				nextUploadError = null;
				return cb(err);
			}
			if (failOnUploadCall && callNumber === failOnUploadCall) {
				failOnUploadCall = null;
				return cb(new Error('Simulated Cloudinary failure'));
			}
			const resourceType = options.resource_type || 'image';
			const publicId = `${options.folder}/${options.public_id}`;
			const secureUrl = `https://res.cloudinary.com/test-cloud/${resourceType}/upload/v1/${publicId}`;
			const record = { options, size: Buffer.concat(chunks).length, public_id: publicId, secure_url: secureUrl };
			cloudinaryUploads.push(record);
			cb(null, { secure_url: secureUrl, public_id: publicId, resource_type: resourceType });
		});
		return stream;
	};

	cloudinary.uploader.destroy = async (publicId, options = {}) => {
		cloudinaryDestroys.push({ publicId, options });
		return { result: 'ok' };
	};

	const mongod = await MongoMemoryServer.create();
	await mongoose.connect(mongod.getUri());
	const server = http.createServer(createApp());
	const io = setupSocket(server);
	await new Promise((r) => server.listen(0, r));
	const url = `http://localhost:${server.address().port}`;

	const api = async (method, path, { token, body } = {}) => {
		const res = await fetch(`${url}/api${path}`, {
			method,
			headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, body: await res.json() };
	};

	const register = async (name) => {
		const { body } = await api('POST', '/auth/register', { body: { name, email: `${name.toLowerCase()}@test.dev`, password: 'password123' } });
		return { token: body.token, user: body.user };
	};

	const sockets = [];
	const socketFor = (token) =>
		new Promise((resolve, reject) => {
			const s = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
			sockets.push(s);
			s.on('connect', () => resolve(s));
			s.on('connect_error', reject);
		});
	const waitFor = (socket, event, ms = 3000) =>
		new Promise((resolve, reject) => {
			const t = setTimeout(() => reject(new Error(`timed out waiting for "${event}"`)), ms);
			socket.once(event, (data) => {
				clearTimeout(t);
				resolve(data);
			});
		});

	const stop = async () => {
		cloudinary.uploader.upload_stream = origUploadStream;
		cloudinary.uploader.destroy = origDestroy;
		sockets.forEach((s) => s.close());
		io.close();
		await new Promise((r) => server.close(r));
		await mongoose.disconnect();
		await mongod.stop();
	};

	return {
		url,
		api,
		register,
		socketFor,
		waitFor,
		stop,
		cloudinaryUploads,
		cloudinaryDestroys,
		failNextUpload: (err = new Error('Simulated Cloudinary failure')) => {
			nextUploadError = err;
		},
		failUploadOnCall: (n) => {
			uploadCallCount = 0;
			failOnUploadCall = n;
		},
	};
};

module.exports = { startTestServer };
