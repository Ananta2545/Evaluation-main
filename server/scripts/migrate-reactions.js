// Non-destructive, idempotent migration for the message reactions collection and unique constraint.
// Usage: node scripts/migrate-reactions.js
const mongoose = require('mongoose');
const env = require('../src/config/env');
const MessageReaction = require('../src/models/messageReaction.model');

const run = async () => {
	await mongoose.connect(env.mongoUri);
	const db = mongoose.connection.db;
	const collectionName = MessageReaction.collection.name;
	const existing = await db.listCollections({ name: collectionName }).toArray();
	if (existing.length === 0) {
		await db.createCollection(collectionName);
		console.log(`[migrate] created collection "${collectionName}"`);
	} else {
		console.log(`[migrate] collection "${collectionName}" already exists (no data modified)`);
	}

	// createIndexes is strictly non-destructive: adds missing indexes without dropping existing data or indexes
	await MessageReaction.createIndexes();
	const indexes = await MessageReaction.collection.indexes();
	console.log('[migrate] ensured indexes:', indexes.map((idx) => idx.name).join(', '));
	await mongoose.disconnect();
};

run().catch((err) => {
	console.error('[migrate] failed:', err);
	process.exit(1);
});
