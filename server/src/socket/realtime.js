// Lets any part of the server (REST controllers, socket handlers) push live events to a person
// and query distributed online presence across all server instances via the Socket.IO Redis adapter.
// Every logged-in socket joins the room "user:<id>", so a person with the app open on multiple
// devices or server instances receives events on all active connections.

class RedisUnavailableError extends Error {
	constructor(message = 'Redis adapter is unavailable') {
		super(message);
		this.name = 'RedisUnavailableError';
		this.status = 503;
	}
}

let io = null;
let redisClients = null;

const userRoom = (userId) => `user:${userId}`;

const setIO = (instance, clients = null) => {
	io = instance;
	redisClients = clients;
};

const isRedisConfigured = () => Boolean(redisClients);

const isRedisReady = () => {
	if (!redisClients) return true;
	return Boolean(redisClients.pubClient?.isReady && redisClients.subClient?.isReady);
};

const assertRedisReady = () => {
	if (redisClients && !isRedisReady()) {
		throw new RedisUnavailableError('Redis pub/sub connection is not ready for distributed socket operations');
	}
};

const emitToUser = (userId, event, payload) => {
	if (!io || !userId) return;
	assertRedisReady();
	io.to(userRoom(userId)).emit(event, payload);
};

const fetchUserSockets = async (userId) => {
	if (!io || !userId) return [];
	assertRedisReady();
	return io.in(userRoom(String(userId))).fetchSockets();
};

const fetchSocketsForUsers = async (userIds) => {
	if (!io) return [];
	const uniqueIds = [...new Set((userIds || []).filter(Boolean).map(String))];
	if (!uniqueIds.length) return [];
	assertRedisReady();
	return io.in(uniqueIds.map(userRoom)).fetchSockets();
};

const isOnline = async (userId) => {
	const sockets = await fetchUserSockets(userId);
	return sockets.length > 0;
};

const getOnlineUserIds = async (userIds) => {
	const sockets = await fetchSocketsForUsers(userIds);
	const online = new Set();
	for (const socket of sockets) {
		if (socket.data?.userId) online.add(String(socket.data.userId));
	}
	return online;
};

module.exports = {
	RedisUnavailableError,
	setIO,
	userRoom,
	isRedisConfigured,
	isRedisReady,
	assertRedisReady,
	emitToUser,
	fetchUserSockets,
	fetchSocketsForUsers,
	isOnline,
	getOnlineUserIds,
};
