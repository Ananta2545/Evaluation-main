const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-distributed-secret';

const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { RedisMemoryServer } = require('redis-memory-server');
const { io: connect } = require('socket.io-client');
const createApp = require('../src/app');
const User = require('../src/models/user.model');
const { createRedisClients } = require('../src/config/redis');
const setupSocket = require('../src/socket');
const { emitToUser, isOnline, RedisUnavailableError } = require('../src/socket/realtime');

const SERVER_ENTRY = path.join(__dirname, '..', 'src', 'index.js');

const getFreePort = () =>
	new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const { port } = srv.address();
			srv.close(() => resolve(port));
		});
	});

const waitForHealth = async (url, expectedOk = true, timeoutMs = 15000) => {
	const deadline = Date.now() + timeoutMs;
	let lastState = 'no response';
	while (Date.now() < deadline) {
		try {
			const res = await fetch(`${url}/api/health`);
			const body = await res.json();
			lastState = `status=${res.status} body=${JSON.stringify(body)}`;
			if (expectedOk ? res.ok && body.ok === true : !res.ok && body.ok === false) return;
		} catch (err) {
			lastState = err.message;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	throw new Error(`Timed out waiting for ${url}/api/health (expectedOk=${expectedOk}; last=${lastState})`);
};

const apiCall = async (baseUrl, method, apiPath, { token, body } = {}) => {
	const res = await fetch(`${baseUrl}/api${apiPath}`, {
		method,
		headers: {
			'Content-Type': 'application/json',
			...(token ? { Authorization: `Bearer ${token}` } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	return { status: res.status, body: await res.json() };
};

const waitForEvent = (socket, event, predicate = () => true, ms = 5000, label = event) =>
	new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			socket.off(event, handler);
			reject(new Error(`Timed out waiting for "${label}"`));
		}, ms);
		const handler = (data) => {
			if (!predicate(data)) return;
			clearTimeout(timer);
			socket.off(event, handler);
			resolve(data);
		};
		socket.on(event, handler);
	});

const expectNoEvent = (socket, event, predicate = () => true, ms = 350) =>
	new Promise((resolve, reject) => {
		const handler = (data) => {
			if (!predicate(data)) return;
			clearTimeout(timer);
			socket.off(event, handler);
			reject(new Error(`Unexpected "${event}" received: ${JSON.stringify(data)}`));
		};
		const timer = setTimeout(() => {
			socket.off(event, handler);
			resolve();
		}, ms);
		socket.on(event, handler);
	});

const connectSocket = (url, token, options = {}) =>
	new Promise((resolve, reject) => {
		const socket = connect(url, {
			auth: { token },
			transports: options.transports || ['websocket'],
			reconnection: options.reconnection ?? false,
			reconnectionDelay: 100,
			reconnectionDelayMax: 300,
		});
		socket.once('connect', () => resolve(socket));
		socket.once('connect_error', reject);
	});

const spawnServerInstance = async ({ port, mongoUri, redisUrl, jwtSecret = 'test-distributed-secret' }) => {
	const logs = [];
	const child = spawn(process.execPath, [SERVER_ENTRY], {
		env: {
			...process.env,
			NODE_ENV: 'test',
			PORT: String(port),
			MONGO_URI: mongoUri,
			REDIS_URL: redisUrl,
			JWT_SECRET: jwtSecret,
			CLIENT_ORIGIN: 'http://localhost:5173',
		},
		stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
	});
	child.stdout.on('data', (d) => logs.push(d.toString()));
	child.stderr.on('data', (d) => logs.push(d.toString()));

	const url = `http://127.0.0.1:${port}`;
	await waitForHealth(url, true);

	const stopGracefully = () =>
		new Promise((resolve) => {
			if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
			const killer = setTimeout(() => child.kill('SIGKILL'), 4000);
			child.once('exit', (code) => {
				clearTimeout(killer);
				resolve(code);
			});
			if (child.connected) child.send('shutdown');
			else child.kill('SIGTERM');
		});

	const killAbruptly = () =>
		new Promise((resolve) => {
			if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
			child.once('exit', (code) => resolve(code));
			child.kill('SIGKILL');
		});

	return { port, url, child, logs, stopGracefully, killAbruptly };
};

// Controllable TCP proxy in front of Redis so tests can simulate real Redis outages and recovery
const createTcpProxy = async (targetHost, targetPort) => {
	const proxyPort = await getFreePort();
	const activeSockets = new Set();
	let server = null;

	const start = () =>
		new Promise((resolve, reject) => {
			server = net.createServer((clientSocket) => {
				const upstream = net.connect(targetPort, targetHost);
				activeSockets.add(clientSocket);
				activeSockets.add(upstream);
				clientSocket.pipe(upstream);
				upstream.pipe(clientSocket);
				const cleanup = () => {
					activeSockets.delete(clientSocket);
					activeSockets.delete(upstream);
					clientSocket.destroy();
					upstream.destroy();
				};
				clientSocket.on('error', cleanup);
				upstream.on('error', cleanup);
				clientSocket.on('close', cleanup);
				upstream.on('close', cleanup);
			});
			server.on('error', reject);
			server.listen(proxyPort, '127.0.0.1', () => resolve());
		});

	const drop = () =>
		new Promise((resolve) => {
			for (const sock of activeSockets) sock.destroy();
			activeSockets.clear();
			if (!server) return resolve();
			server.close(() => {
				server = null;
				resolve();
			});
		});

	await start();
	return { port: proxyPort, url: `redis://127.0.0.1:${proxyPort}`, start, drop };
};

let mongod, redisServer, mongoUri, redisUrl;
let serverA, serverB;
let alice, bob, carol, chatId;

before(async () => {
	[mongod, redisServer] = await Promise.all([MongoMemoryServer.create(), new RedisMemoryServer()]);
	mongoUri = mongod.getUri('vedaz-d2-test');
	const [redisHost, redisPort] = await Promise.all([redisServer.getHost(), redisServer.getPort()]);
	redisUrl = `redis://${redisHost}:${redisPort}`;

	const [portA, portB] = await Promise.all([getFreePort(), getFreePort()]);
	[serverA, serverB] = await Promise.all([
		spawnServerInstance({ port: portA, mongoUri, redisUrl }),
		spawnServerInstance({ port: portB, mongoUri, redisUrl }),
	]);

	const reg = async (baseUrl, name) => {
		const { status, body } = await apiCall(baseUrl, 'POST', '/auth/register', {
			body: { name, email: `${name.toLowerCase()}@d2.test`, password: 'password123' },
		});
		assert.equal(status, 201);
		return { token: body.token, user: body.user };
	};

	alice = await reg(serverA.url, 'Alice');
	bob = await reg(serverB.url, 'Bob');
	carol = await reg(serverA.url, 'Carol');

	const chatRes = await apiCall(serverA.url, 'POST', '/chats', {
		token: alice.token,
		body: { userId: bob.user._id },
	});
	assert.equal(chatRes.status, 201);
	chatId = chatRes.body.chat._id;
});

after(async () => {
	await Promise.allSettled([serverA?.stopGracefully(), serverB?.stopGracefully()]);
	await Promise.allSettled([mongod?.stop(), redisServer?.stop()]);
});

test('cross-instance messaging, persistence, typing, and delivery/read receipts across separate Node processes', async () => {
	assert.notEqual(serverA.child.pid, serverB.child.pid);
	assert.notEqual(serverA.port, serverB.port);

	const sockAlice = await connectSocket(serverA.url, alice.token, { transports: ['polling', 'websocket'] });
	const sockBob = await connectSocket(serverB.url, bob.token, { transports: ['polling', 'websocket'] });

	try {
		// Typing indicator from Server A reaches Server B
		const typingPromise = waitForEvent(sockBob, 'typing', (e) => e.chatId === chatId && e.senderId === alice.user._id);
		sockAlice.emit('typing', { chatId });
		await typingPromise;

		const stopTypingPromise = waitForEvent(sockBob, 'stopTyping', (e) => e.chatId === chatId && e.senderId === alice.user._id);
		sockAlice.emit('stopTyping', { chatId });
		await stopTypingPromise;

		// Message sent from User A (Server A) arrives in real time on User B (Server B)
		const messageId = '66f000000000000000000101';
		const sentPromise = waitForEvent(sockAlice, 'messageSent', (m) => m._id === messageId);
		const receivedPromise = waitForEvent(sockBob, 'newMessageReceived', (m) => m._id === messageId);
		const ack = await new Promise((resolve) => {
			sockAlice.emit('newMessage', { chatId, message: 'hello across processes', _id: messageId }, resolve);
		});
		assert.equal(ack.ok, true);

		const [sentDto, receivedDto] = await Promise.all([sentPromise, receivedPromise]);
		assert.equal(sentDto.content, 'hello across processes');
		assert.equal(receivedDto.content, 'hello across processes');
		assert.equal(receivedDto.sender, alice.user._id);

		// Delivery receipt emitted on Server B reaches User A on Server A
		const deliveredPromise = waitForEvent(
			sockAlice,
			'messages_status',
			(e) => e.chatId === chatId && e.status === 'delivered' && e.messageIds.includes(messageId)
		);
		sockBob.emit('message_delivered', { chatId, messageIds: [messageId] });
		await deliveredPromise;

		// Read receipt emitted on Server B reaches User A on Server A
		const readPromise = waitForEvent(
			sockAlice,
			'messages_status',
			(e) => e.chatId === chatId && e.status === 'read' && e.messageIds.includes(messageId)
		);
		sockBob.emit('messages_read', { chatId, messageIds: [messageId] });
		await readPromise;

		// Message persisted in shared MongoDB is visible via REST on Server B
		const history = await apiCall(serverB.url, 'GET', `/messages/${chatId}`, { token: bob.token });
		assert.equal(history.status, 200);
		const stored = history.body.messages.find((m) => m._id === messageId);
		assert.ok(stored);
		assert.equal(stored.status, 'read');
		assert.equal(stored.content, 'hello across processes');
	} finally {
		sockAlice.close();
		sockBob.close();
		await new Promise((r) => setTimeout(r, 100));
	}
});

test('distributed presence: user connected to both instances stays online until final disconnect and restores on reconnect', async () => {
	const sockBob = await connectSocket(serverB.url, bob.token);
	let sockAlice1 = null;
	let sockAlice2 = null;
	let sockAlice3 = null;

	try {
		// 1. Alice connects first device to Server A -> Bob on Server B sees Alice come online
		const onlineEvent = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true);
		sockAlice1 = await connectSocket(serverA.url, alice.token);
		await onlineEvent;

		const chatOnB = await apiCall(serverB.url, 'GET', `/chats/${chatId}`, { token: bob.token });
		assert.equal(chatOnB.body.chat.partner.online, true);

		// 2. Alice connects second device to Server B -> should not falsely mark offline or lose presence
		sockAlice2 = await connectSocket(serverB.url, alice.token);
		await new Promise((r) => setTimeout(r, 100));

		// 3. Disconnect Alice's first connection (Server A) -> Alice MUST remain online via Server B
		const noOfflineYet = expectNoEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === false, 350);
		sockAlice1.close();
		sockAlice1 = null;
		await noOfflineYet;

		const chatAfterFirstDisconnect = await apiCall(serverA.url, 'GET', `/chats/${chatId}`, { token: bob.token });
		assert.equal(chatAfterFirstDisconnect.body.chat.partner.online, true);

		// 4. Disconnect Alice's final connection (Server B) -> Bob sees Alice go offline
		const offlineEvent = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === false);
		sockAlice2.close();
		sockAlice2 = null;
		await offlineEvent;

		const chatAfterFinalDisconnect = await apiCall(serverB.url, 'GET', `/chats/${chatId}`, { token: bob.token });
		assert.equal(chatAfterFinalDisconnect.body.chat.partner.online, false);
		assert.ok(chatAfterFinalDisconnect.body.chat.partner.lastSeenAt);

		// 5. Reconnect Alice on Server B -> Bob receives isOnline: true and Carol/Alice get accurate onlineUsers
		const restoredOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true);
		sockAlice3 = await connectSocket(serverB.url, alice.token);
		const onlineUsersPromise = waitForEvent(sockAlice3, 'onlineUsers');
		const [, onlineUsers] = await Promise.all([restoredOnline, onlineUsersPromise]);
		assert.ok(onlineUsers.includes(bob.user._id));
	} finally {
		sockAlice1?.close();
		sockAlice2?.close();
		sockAlice3?.close();
		sockBob.close();
		await new Promise((r) => setTimeout(r, 100));
	}
});

test('failure recovery: server restart with client reconnection and abrupt crash stale-connection cleanup', async () => {
	const sockBob = await connectSocket(serverB.url, bob.token);
	const aliceInitialOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true, 5000, 'aliceInitialOnline');
	const sockAlice = await connectSocket(serverA.url, alice.token, { reconnection: true });

	try {
		await aliceInitialOnline;

		// 1. Gracefully restart Server A -> Alice disconnects, Bob sees offline, then Alice auto-reconnects
		const bobSeesOffline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === false, 5000, 'bobSeesOffline');
		const aliceDisconnected = waitForEvent(sockAlice, 'disconnect', () => true, 5000, 'aliceDisconnected');
		const exitCode = await serverA.stopGracefully();
		assert.equal(exitCode, 0);
		await Promise.all([bobSeesOffline, aliceDisconnected]);

		const bobSeesReconnect = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true, 5000, 'bobSeesReconnect');
		const aliceReconnected = waitForEvent(sockAlice, 'connect', () => true, 5000, 'aliceReconnected');
		serverA = await spawnServerInstance({ port: serverA.port, mongoUri, redisUrl });
		await Promise.all([aliceReconnected, bobSeesReconnect]);

		// Verify cross-instance messaging still works after Server A restarted
		const msgId = '66f000000000000000000102';
		const recv = waitForEvent(sockBob, 'newMessageReceived', (m) => m._id === msgId, 5000, 'afterRestartRecv');
		const ack = await new Promise((r) => sockAlice.emit('newMessage', { chatId, message: 'after restart', _id: msgId }, r));
		assert.equal(ack.ok, true);
		assert.equal((await recv).content, 'after restart');

		// 2. Abrupt server crash (SIGKILL) -> surviving Server B must not hang on stale node and reports offline
		const ephemeralPort = await getFreePort();
		let serverC = null;
		let sockCarol = null;
		try {
			serverC = await spawnServerInstance({ port: ephemeralPort, mongoUri, redisUrl });
			const chatAC = await apiCall(serverB.url, 'POST', '/chats', { token: bob.token, body: { userId: carol.user._id } });
			const chatACId = chatAC.body.chat._id;

			const bobSeesCarolOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === carol.user._id && e.online === true, 5000, 'bobSeesCarolOnline');
			sockCarol = await connectSocket(serverC.url, carol.token);
			await bobSeesCarolOnline;

			await serverC.killAbruptly();
			sockCarol.close();
			sockCarol = null;

			// Surviving Server B immediately resolves distributed presence without hanging on dead Server C
			const carolChat = await apiCall(serverB.url, 'GET', `/chats/${chatACId}`, { token: bob.token });
			assert.equal(carolChat.status, 200);
			assert.equal(carolChat.body.chat.partner.online, false);
		} finally {
			sockCarol?.close();
			await Promise.allSettled([serverC?.killAbruptly()]);
		}
	} finally {
		sockAlice.close();
		sockBob.close();
		await new Promise((r) => setTimeout(r, 100));
	}
});

test('Redis failure handling: refuses silent startup fallback, fails honestly during outage, and recovers on reconnect', async () => {
	// 1. Startup fails loudly when Redis is unreachable (never silently degrades to local-only mode)
	const unusedRedisPort = await getFreePort();
	const dummyHttp = http.createServer(createApp());
	await assert.rejects(
		setupSocket(dummyHttp, {
			redisUrl: `redis://127.0.0.1:${unusedRedisPort}`,
			redisOptions: { startupMaxRetries: 1, connectTimeoutMs: 500 },
		})
	);

	// 2. Runtime Redis interruption & recovery across two independent instances
	const [rHost, rPort] = [await redisServer.getHost(), await redisServer.getPort()];
	const proxy = await createTcpProxy(rHost, rPort);
	const [port1, port2] = await Promise.all([getFreePort(), getFreePort()]);
	const inst1 = await spawnServerInstance({ port: port1, mongoUri, redisUrl: proxy.url });
	const inst2 = await spawnServerInstance({ port: port2, mongoUri, redisUrl: proxy.url });

	const sAlice = await connectSocket(inst1.url, alice.token);
	const sBob = await connectSocket(inst2.url, bob.token);

	try {
		// Healthy before outage: send an unread message so we can verify advanceStatus does not mutate DB during outage
		await waitForHealth(inst1.url, true);
		await waitForHealth(inst2.url, true);
		const preOutageMsgId = '66f000000000000000000105';
		const preRecv = waitForEvent(sBob, 'newMessageReceived', (m) => m._id === preOutageMsgId);
		const preAck = await new Promise((resolve) => {
			sAlice.emit('newMessage', { chatId, message: 'before outage', _id: preOutageMsgId }, resolve);
		});
		assert.equal(preAck.ok, true);
		await preRecv;

		// Interrupt Redis connectivity
		await proxy.drop();
		await waitForHealth(inst1.url, false);
		await waitForHealth(inst2.url, false);

		// Presence REST endpoint must fail honestly (503) rather than reporting false offline status
		const chatsRes = await apiCall(inst1.url, 'GET', '/chats', { token: alice.token });
		assert.equal(chatsRes.status, 503);

		// createMessage must fail BEFORE inserting into MongoDB when Redis is down
		const outageMsgId = '66f000000000000000000103';
		const failedAck = await new Promise((resolve) => {
			sAlice.emit('newMessage', { chatId, message: 'during outage', _id: outageMsgId }, resolve);
		});
		assert.equal(failedAck.ok, false);

		// advanceStatus must fail (503) BEFORE mutating MongoDB message status when Redis is down
		const readDuringOutage = await apiCall(inst2.url, 'PUT', `/messages/read/${chatId}`, { token: bob.token });
		assert.equal(readDuringOutage.status, 503);

		const historyDuringOutage = await apiCall(inst1.url, 'GET', `/messages/${chatId}`, { token: alice.token });
		assert.equal(historyDuringOutage.status, 200);
		assert.equal(historyDuringOutage.body.messages.some((m) => m._id === outageMsgId), false);
		const preOutageStored = historyDuringOutage.body.messages.find((m) => m._id === preOutageMsgId);
		assert.equal(preOutageStored.status, 'sent');

		// Restore Redis connectivity and wait for both instances to recover
		await proxy.start();
		await waitForHealth(inst1.url, true);
		await waitForHealth(inst2.url, true);

		// Retrying createMessage and advanceStatus works end-to-end after Redis reconnects
		const recvOutageRetry = waitForEvent(sBob, 'newMessageReceived', (m) => m._id === outageMsgId);
		const okAck = await new Promise((resolve) => {
			sAlice.emit('newMessage', { chatId, message: 'during outage', _id: outageMsgId }, resolve);
		});
		assert.equal(okAck.ok, true);
		assert.equal((await recvOutageRetry).content, 'during outage');

		const readEvent = waitForEvent(
			sAlice,
			'messages_status',
			(e) => e.chatId === chatId && e.status === 'read' && e.messageIds.includes(preOutageMsgId) && e.messageIds.includes(outageMsgId)
		);
		const readAfterRecovery = await apiCall(inst2.url, 'PUT', `/messages/read/${chatId}`, { token: bob.token });
		assert.equal(readAfterRecovery.status, 200);
		await readEvent;
	} finally {
		sAlice.close();
		sBob.close();
		await Promise.allSettled([inst1.stopGracefully(), inst2.stopGracefully()]);
		await proxy.drop();
	}
});

test('realtime helpers throw RedisUnavailableError when Redis clients are not ready', async () => {
	// Verify module-level guard directly in-process with a disconnected fake Redis client pair
	await mongoose.connect(mongoUri);
	const httpSrv = http.createServer(createApp());
	const io = await setupSocket(httpSrv, {
		redisClients: {
			pubClient: {
				isReady: false,
				isOpen: false,
				pSubscribe: () => { },
				on: () => { },
				off: () => { },
			},
			subClient: {
				isReady: false,
				isOpen: false,
				pSubscribe: () => { },
				subscribe: () => { },
				pUnsubscribe: () => { },
				unsubscribe: () => { },
				on: () => { },
				off: () => { },
			},
		},
	});

	try {
		assert.throws(() => emitToUser(alice.user._id, 'typing', { chatId }), RedisUnavailableError);
		await assert.rejects(isOnline(alice.user._id), RedisUnavailableError);
	} finally {
		await io.close();
		await mongoose.disconnect();
	}
});

test('stale client connection expires via heartbeat and updates distributed presence across instances', async () => {
	await mongoose.connect(mongoUri);
	const httpSrv = http.createServer(createApp());
	const io = await setupSocket(httpSrv, { redisUrl, pingInterval: 200, pingTimeout: 250 });
	let sockBob = null;
	let sockAlice = null;

	try {
		await new Promise((resolve) => httpSrv.listen(0, '127.0.0.1', resolve));
		const srvUrl = `http://127.0.0.1:${httpSrv.address().port}`;

		sockBob = await connectSocket(serverB.url, bob.token);
		const bobSeesOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true, 5000, 'staleOnline');
		sockAlice = await connectSocket(srvUrl, alice.token);
		await bobSeesOnline;

		// Terminate the underlying TCP/WebSocket abruptly without a close frame (simulates frozen tab / dropped network)
		const bobSeesOffline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === false, 5000, 'staleOffline');
		const rawSocket = sockAlice.io.engine.transport.socket || sockAlice.io.engine.transport.ws;
		if (rawSocket && typeof rawSocket.terminate === 'function') rawSocket.terminate();
		else sockAlice.io.engine.close();
		await bobSeesOffline;
	} finally {
		sockAlice?.close();
		sockBob?.close();
		await io.shutdown();
		await mongoose.disconnect();
	}
});

test('asymmetric Redis startup failure: subClient failure rejects startup even after pubClient becomes ready', async () => {
	const [rHost, rPort] = [await redisServer.getHost(), await redisServer.getPort()];
	const gatePort = await getFreePort();
	const activeSockets = new Set();
	let connectionCount = 0;

	// Allow only the 1st connection (pubClient) through to Redis; reject the 2nd+ (subClient) immediately
	const gate = net.createServer((clientSocket) => {
		connectionCount += 1;
		if (connectionCount > 1) {
			clientSocket.destroy();
			return;
		}
		const upstream = net.connect(rPort, rHost);
		activeSockets.add(clientSocket);
		activeSockets.add(upstream);
		clientSocket.pipe(upstream);
		upstream.pipe(clientSocket);
		const cleanup = () => {
			activeSockets.delete(clientSocket);
			activeSockets.delete(upstream);
			clientSocket.destroy();
			upstream.destroy();
		};
		clientSocket.on('error', cleanup);
		upstream.on('error', cleanup);
		clientSocket.on('close', cleanup);
		upstream.on('close', cleanup);
	});

	await new Promise((resolve) => gate.listen(gatePort, '127.0.0.1', resolve));
	try {
		await assert.rejects(
			createRedisClients(`redis://127.0.0.1:${gatePort}`, { startupMaxRetries: 2, connectTimeoutMs: 500 }),
			/(pub|sub) initial connection failed/
		);
	} finally {
		for (const sock of activeSockets) sock.destroy();
		activeSockets.clear();
		await new Promise((resolve) => gate.close(resolve));
	}
});

test('disconnect/reconnect race: reconnect during disconnect cleanup prevents stale offline broadcast', async () => {
	await mongoose.connect(mongoUri);
	const httpSrv = http.createServer(createApp());
	const io = await setupSocket(httpSrv, { redisUrl });
	const originalUpdateOne = User.updateOne.bind(User);
	let releaseUpdateOne = null;
	let sockBob = null;
	let sockAlice1 = null;
	let sockAliceB = null;

	try {
		await new Promise((resolve) => httpSrv.listen(0, '127.0.0.1', resolve));
		const srvUrl = `http://127.0.0.1:${httpSrv.address().port}`;

		sockBob = await connectSocket(serverB.url, bob.token);
		const initialOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true, 5000, 'raceInitialOnline');
		sockAlice1 = await connectSocket(srvUrl, alice.token);
		await initialOnline;

		// Pause disconnect cleanup inside User.updateOne (after 1st isOnline check, before 2nd isOnline check)
		let markEntered;
		const enteredUpdateOne = new Promise((resolve) => {
			markEntered = resolve;
		});
		const updateGate = new Promise((resolve) => {
			releaseUpdateOne = resolve;
		});
		User.updateOne = async (...args) => {
			markEntered();
			await updateGate;
			return originalUpdateOne(...args);
		};

		const noStaleOffline = expectNoEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === false, 500);
		sockAlice1.close();
		await enteredUpdateOne;

		// While disconnect cleanup is mid-flight, Alice reconnects on independent Server B
		const reconnectedOnline = waitForEvent(sockBob, 'isOnline', (e) => e.userId === alice.user._id && e.online === true, 5000, 'raceReconnectOnline');
		sockAliceB = await connectSocket(serverB.url, alice.token);
		await reconnectedOnline;

		// Release disconnect cleanup; 2nd distributed isOnline() check must abort the offline broadcast
		releaseUpdateOne();
		releaseUpdateOne = null;
		await noStaleOffline;

		const [chatOnA, chatOnB] = await Promise.all([
			apiCall(serverA.url, 'GET', `/chats/${chatId}`, { token: bob.token }),
			apiCall(serverB.url, 'GET', `/chats/${chatId}`, { token: bob.token }),
		]);
		assert.equal(chatOnA.body.chat.partner.online, true);
		assert.equal(chatOnB.body.chat.partner.online, true);
	} finally {
		releaseUpdateOne?.();
		User.updateOne = originalUpdateOne;
		sockAlice1?.close();
		sockAliceB?.close();
		sockBob?.close();
		await io.shutdown();
		await mongoose.disconnect();
	}
});
