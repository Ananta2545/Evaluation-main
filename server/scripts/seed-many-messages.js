// Seeds a chat with 500+ messages for testing pagination
// npm run seed first, then run this: node server/scripts/seed-many-messages.js
const mongoose = require('mongoose');
const env = require('../src/config/env');
const User = require('../src/models/user.model');
const Chat = require('../src/models/chat.model');
const Message = require('../src/models/message.model');

(async () => {
	await mongoose.connect(env.mongoUri);
	
	// Get the chat between Asha and Ben
	const asha = await User.findOne({ email: 'asha@example.com' });
	const ben = await User.findOne({ email: 'ben@example.com' });
	
	if (!asha || !ben) {
		console.error('Please run npm run seed first to create demo users');
		process.exit(1);
	}
	
	const pairKey = Chat.makePairKey(asha._id, ben._id);
	let chat = await Chat.findOne({ pairKey });
	
	if (!chat) {
		chat = await Chat.create({
			participants: [asha._id, ben._id],
			pairKey
		});
	}
	
	// Count existing messages
	const existing = await Message.countDocuments({ chat: chat._id });
	console.log(`Chat already has ${existing} messages`);
	
	if (existing >= 500) {
		console.log('Chat already has 500+ messages');
		process.exit(0);
	}
	
	const toCreate = 550 - existing;
	let t = Date.now() - toCreate * 1000; // Space them out by 1 second each
	const messages = [];
	
	for (let i = 0; i < toCreate; i++) {
		messages.push({
			chat: chat._id,
			sender: i % 2 === 0 ? asha._id : ben._id,
			content: `Message ${existing + i + 1}: ${i % 2 === 0 ? 'Asha' : 'Ben'} says hello! This is message number ${existing + i + 1}`,
			status: 'read',
			createdAt: new Date((t += 1000)),
			updatedAt: new Date(t)
		});
	}
	
	await Message.insertMany(messages);
	console.log(`Created ${toCreate} messages. Chat now has ${existing + toCreate} messages total.`);
	
	await mongoose.disconnect();
})().catch((e) => {
	console.error(e);
	process.exit(1);
});
