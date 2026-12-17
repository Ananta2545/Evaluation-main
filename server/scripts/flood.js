// Floods the server the way a spam script would, and prints each second what got through.
// Meanwhile another person sends one message a second, to show a flood does not slow anybody else down.
//   npm run dev:memory                      (first, in another terminal: the seeded demo server)
//   npm run flood -w server                 asha -> ben, 1000 messages a second for 10 s
//   npm run flood -w server -- --same       the same text every time: shows the spam guard
//   options: --rate 1000  --seconds 10  --url http://localhost:5050
const crypto = require('crypto');
const { parseArgs } = require('util');
const { io: connect } = require('socket.io-client');

const { values: opts } = parseArgs({
	options: {
		rate: { type: 'string', default: '1000' },
		seconds: { type: 'string', default: '10' },
		same: { type: 'boolean', default: false },
		url: { type: 'string', default: 'http://localhost:5050' },
	},
});
const rate = Number(opts.rate);
const seconds = Number(opts.seconds);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const api = async (path, { token, body } = {}) => {
	const res = await fetch(`${opts.url}/api${path}`, {
		method: body ? 'POST' : 'GET',
		headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body && JSON.stringify(body),
	});
	const data = await res.json();
	if (!res.ok) throw new Error(`${path}: ${data.message || res.status}`);
	return data;
};

// Logs in as one demo person, opens their chat with another and connects, like the app does
const openChat = async (from, to) => {
	const { token } = await api('/auth/login', { body: { email: `${from}@example.com`, password: 'password123' } });
	const { users } = await api(`/users?search=${to}@example.com`, { token });
	const { chat } = await api('/chats', { token, body: { userId: users[0]._id } });
	const socket = connect(opts.url, { auth: { token }, transports: ['websocket'] });
	await new Promise((resolve, reject) => {
		socket.once('connect', resolve);
		socket.once('connect_error', reject);
	});
	return { socket, chatId: chat._id };
};

const send = (socket, chatId, message) =>
	new Promise((resolve) => socket.emit('newMessage', { chatId, message, _id: crypto.randomBytes(12).toString('hex') }, resolve));

// How many answers of each kind; the usual ones first, so the columns stay in place
const tally = () => ({ ok: 0, RATE_LIMITED: 0, DUPLICATE: 0, MUTED: 0 });
const show = (counts) => Object.entries(counts).map(([code, n]) => `${code} ${String(n).padStart(4)}`).join('   ');

(async () => {
	if (!(rate > 0 && seconds > 0)) throw new Error('--rate and --seconds must be numbers above 0');
	const flooder = await openChat('asha', 'ben');
	const normal = await openChat('chitra', 'dev');
	console.log(`asha -> ben: ${rate} messages a second for ${seconds} s${opts.same ? ', always the same text' : ''}. chitra -> dev: one a second.\n`);

	let thisSecond = tally();
	const total = tally();
	const count = (ack) => {
		const code = ack.ok ? 'ok' : ack.code;
		for (const counts of [thisSecond, total]) counts[code] = (counts[code] || 0) + 1;
	};

	// Timers are not exact (about 15 ms on Windows), so each tick sends everything that is due by now
	const started = Date.now();
	let sent = 0;
	const sendDue = () => {
		const due = Math.min(rate * seconds, Math.floor(((Date.now() - started) / 1000) * rate));
		for (; sent < due; sent++) send(flooder.socket, flooder.chatId, opts.same ? 'Cheap followers, visit spam.example now!' : `Flood message #${sent + 1}`).then(count);
	};
	const flood = setInterval(sendDue, 5);

	let normalAnswer = 'no answer yet';
	let slowest = 0;
	const sendNormal = async () => {
		const sentAt = Date.now();
		const ack = await send(normal.socket, normal.chatId, `Hi Dev, just a normal message (${new Date().toLocaleTimeString()})`);
		const ms = Date.now() - sentAt;
		slowest = Math.max(slowest, ms);
		normalAnswer = `${ack.ok ? 'ok' : ack.code} in ${ms} ms`;
	};
	sendNormal();
	const normalUser = setInterval(sendNormal, 1000);

	for (let second = 1; second <= seconds; second++) {
		await wait(started + second * 1000 - Date.now());
		sendDue();
		console.log(`${String(second).padStart(3)} s   sent ${String(sent).padStart(6)}   ${show(thisSecond)}   | chitra: ${normalAnswer}`);
		thisSecond = tally();
	}
	clearInterval(flood);
	clearInterval(normalUser);
	await wait(1000); // the last answers

	console.log(`\nasha sent ${sent} messages: ${show(total)}`);
	console.log(`Only the ${total.ok} "ok" ones were saved and delivered to ben. chitra's slowest answer: ${slowest} ms.`);
	flooder.socket.close();
	normal.socket.close();
	process.exit(0);
})().catch((err) => {
	console.error(`flood: ${err.message}`);
	console.error('Is the demo server running? Start it with "npm run dev:memory" (or seed your database with "npm run seed").');
	process.exit(1);
});
