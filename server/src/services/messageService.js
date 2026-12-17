const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, emitToUsers, isOnline } = require('../socket/realtime');
const { idOf, othersOf } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's apps get `messageSent` (the sending app uses it to show the first tick),
 *    the apps of every other member of the chat get `newMessageReceived`
 *  - `enc` is the encrypted text (the server cannot read it); `content` is only for system notices
 *  - `type: 'system'` is a notice about the chat itself (see groupService); it has no ticks
 */
const createMessage = async ({ chat, senderId, id, content = '', enc, attachments = [], type = 'text' }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, enc, attachments, type, recipients: othersOf(chat, senderId), status: type === 'system' ? 'read' : 'sent' });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	emitToUser(senderId, 'messageSent', dto);
	emitToUsers(othersOf(chat, senderId), 'newMessageReceived', dto);
	return { message, dto };
};

const RANK_NAMES = Object.keys(STATUS_RANK);
const below = (status) => RANK_NAMES.filter((s) => STATUS_RANK[s] < STATUS_RANK[status]);

// The status of a message for *everyone*: "read" only when every recipient has read it, "delivered" when every one has it.
// Only people still in the chat count (someone who left can't hold the ticks back). Messages saved before groups existed
// have no `recipients`: their recipient is the other person of the chat.
const aggregateStatus = (message, chat) => {
	const members = new Set(chat.participants.map(idOf));
	const sender = String(message.sender);
	const recipients = (message.recipients?.length ? message.recipients.map(String) : [...members].filter((m) => m !== sender)).filter((r) => members.has(r));
	const read = new Set((message.readBy || []).map(String));
	const delivered = new Set((message.deliveredTo || []).map(String));
	if (recipients.every((r) => read.has(r))) return 'read';
	if (recipients.every((r) => delivered.has(r) || read.has(r))) return 'delivered';
	return 'sent';
};

// Saves a new status (never backwards) and tells each sender, one event per sender and status
const applyStatus = async (chatId, changes) => {
	const groups = new Map();
	for (const { id, sender, status } of changes) {
		const key = `${sender}:${status}`;
		groups.set(key, { sender: String(sender), status, ids: [...(groups.get(key)?.ids || []), String(id)] });
	}
	for (const { sender, status, ids } of groups.values()) emitToUser(sender, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
};

const raiseStatus = async (message, chat) => {
	const next = aggregateStatus(message, chat);
	if (STATUS_RANK[next] <= STATUS_RANK[message.status]) return null;
	const { modifiedCount } = await Message.updateOne({ _id: message._id, status: { $in: below(next) } }, { $set: { status: next } });
	return modifiedCount ? { id: message._id, sender: message.sender, status: next } : null;
};

/**
 * `receiverId` has the messages (status "delivered") or has seen them ("read"). Their own tick is recorded per person, and a
 * message moves forward (never back) only when *every* recipient has reached that step. The senders are told about every
 * message that moved. Returns the ids that moved.
 *  - `chat` is the chat document (its participants decide who still counts)
 */
const advanceStatus = async ({ chat, receiverId, messageIds, status }) => {
	const filter = { chat: chat._id, type: 'text', sender: { $ne: receiverId }, status: { $ne: 'read' } };
	filter[status === 'read' ? 'readBy' : 'deliveredTo'] = { $ne: receiverId };
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const candidates = await Message.find(filter, { sender: 1, recipients: 1 }).lean();
	const changes = [];
	for (const candidate of candidates) {
		const recipients = candidate.recipients?.length ? candidate.recipients.map(String) : othersOf(chat, candidate.sender);
		if (!recipients.includes(String(receiverId))) continue; // joined after this message was sent
		// $addToSet returns the message with everyone's ticks so far: two people reading at once can't both think they are last
		const updated = await Message.findOneAndUpdate(
			{ _id: candidate._id },
			{ $addToSet: status === 'read' ? { readBy: receiverId, deliveredTo: receiverId } : { deliveredTo: receiverId } },
			{ new: true, projection: { sender: 1, recipients: 1, deliveredTo: 1, readBy: 1, status: 1 } }
		).lean();
		const change = updated && (await raiseStatus(updated, chat));
		if (change) changes.push(change);
	}
	await applyStatus(chat._id, changes);
	return changes.map((c) => String(c.id));
};

/** Someone left the chat: messages that were only waiting for them may now be delivered or read by everyone left */
const refreshStatuses = async (chat) => {
	const messages = await Message.find({ chat: chat._id, type: 'text', status: { $ne: 'read' } }, { sender: 1, recipients: 1, deliveredTo: 1, readBy: 1, status: 1 }).lean();
	const changes = (await Promise.all(messages.map((m) => raiseStatus(m, chat)))).filter(Boolean);
	await applyStatus(chat._id, changes);
};

module.exports = { createMessage, advanceStatus, refreshStatuses, isOnline };
