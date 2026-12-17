require('dotenv').config();

// Falls back when missing or <= 0 so a bad env value cannot disable or break the limiter
const positive = (name, fallback) => {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value > 0 ? value : fallback;
};

const env = {
	port: Number(process.env.PORT) || 5050,
	mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/vedaz-chat',
	jwtSecret: process.env.JWT_SECRET || '',
	jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
	clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()),
	isProd: process.env.NODE_ENV === 'production',
	// Per-user socket rate limits; defaults stay well above normal chatting
	socketLimits: {
		messageBurst: positive('MESSAGE_BURST', 20),
		messagePerSec: positive('MESSAGE_PER_SEC', 5),
		typingBurst: positive('TYPING_BURST', 10),
		typingPerSec: positive('TYPING_PER_SEC', 2),
		repeatMax: positive('SPAM_REPEAT_MAX', 5),
		repeatWindowMs: positive('SPAM_REPEAT_WINDOW_SECONDS', 10) * 1000,
		strikeMax: positive('ABUSE_STRIKES', 30),
		strikeWindowMs: positive('ABUSE_STRIKE_WINDOW_SECONDS', 10) * 1000,
		cooldownMs: positive('ABUSE_COOLDOWN_SECONDS', 30) * 1000,
	},
};

if (!env.jwtSecret) {
	if (env.isProd) throw new Error('JWT_SECRET must be set in production');
	env.jwtSecret = 'dev-only-secret-change-me';
	console.warn('[config] JWT_SECRET is not set, using an insecure development default');
}

module.exports = env;
