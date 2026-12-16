const mongoose = require('mongoose');
const env = require('../src/config/env');
const User = require('../src/models/user.model');
const Chat = require('../src/models/chat.model');
const Message = require('../src/models/message.model');

const MESSAGE_COUNT = 500;
const MESSAGE_PREFIX = 'Demo history ';

const seedDemoHistory = async () => {
	if (env.isProd) throw new Error('Demo history can only be seeded outside production');
	await mongoose.connect(env.mongoUri);
	try {
		const [asha, ben] = await Promise.all([User.findOne({ email: 'asha@example.com' }), User.findOne({ email: 'ben@example.com' })]);
		if (!asha || !ben) throw new Error('Demo users not found. Run the regular seed first.');

		const pairKey = Chat.makePairKey(asha._id, ben._id);
		const chat = await Chat.findOne({ pairKey });
		if (!chat) throw new Error('Asha and Ben chat not found. Run the regular seed first.');

		const existing = await Message.find({ chat: chat._id, content: /^Demo history \d{3}$/ }).select('content').lean();
		const existingNumbers = new Set(existing.map((message) => Number(message.content.slice(MESSAGE_PREFIX.length))));
		const lastMessage = await Message.findOne({ chat: chat._id, content: { $not: /^Demo history \d{3}$/ } })
			.sort({ createdAt: -1 })
			.select('createdAt')
			.lean();
		const firstTimestamp = lastMessage ? new Date(lastMessage.createdAt).getTime() + 1 : Date.now() - MESSAGE_COUNT;
		const messages = [];

		for (let number = 1; number <= MESSAGE_COUNT; number++) {
			if (existingNumbers.has(number)) continue;
			const createdAt = new Date(firstTimestamp + number - 1);
			messages.push({
				chat: chat._id,
				sender: number % 2 === 1 ? asha._id : ben._id,
				content: `${MESSAGE_PREFIX}${String(number).padStart(3, '0')}`,
				status: 'read',
				createdAt,
				updatedAt: createdAt,
			});
		}

		if (messages.length) await Message.insertMany(messages);
		const lastDemoMessageAt = new Date(firstTimestamp + MESSAGE_COUNT - 1);
		await Chat.updateOne({ _id: chat._id }, { $max: { lastActivityAt: lastDemoMessageAt } });
		console.log(`Demo history ready: ${existingNumbers.size + messages.length} messages (${messages.length} inserted).`);
	} finally {
		await mongoose.disconnect();
	}
};

seedDemoHistory().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
