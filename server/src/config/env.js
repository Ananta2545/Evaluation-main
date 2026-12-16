const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

const env = {
	port: Number(process.env.PORT) || 5050,
	mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/vedaz-chat',
	jwtSecret: process.env.JWT_SECRET || '',
	jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
	clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',').map((s) => s.trim()),
	isProd: process.env.NODE_ENV === 'production',
	cloudinary: {
		cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
		apiKey: process.env.CLOUDINARY_API_KEY || '',
		apiSecret: process.env.CLOUDINARY_API_SECRET || '',
	},
};

if (!env.jwtSecret) {
	if (env.isProd) throw new Error('JWT_SECRET must be set in production');
	env.jwtSecret = 'dev-only-secret-change-me';
	console.warn('[config] JWT_SECRET is not set, using an insecure development default');
}

module.exports = env;
