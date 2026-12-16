import { useEffect } from 'react';
import type { Socket } from 'socket.io-client';
import {
	OUTBOX_CHANGE_EVENT,
	readOutbox,
	removeOutboxEntry,
	setOutboxFailed,
	type OutboxEntry,
} from '~/lib/outbox';

const SEND_TIMEOUT_MS = 30_000;
type SendResult = 'ok' | 'rejected' | 'offline';

/**
 * Sends one entry and waits for its ack. Resolves "offline" immediately on disconnect/airplane mode and terrible networks, so a quick
 * connect/disconnect (e.g like switching from mobile data to wifi) keeps the queue as "sending" and the next connection retries the same id.
 */
const sendEntry = (socket: Socket, entry: OutboxEntry): Promise<SendResult> =>
	new Promise((resolve) => {
		if (!socket.connected) return resolve('offline');
		let settled = false;
		const finish = (result: SendResult) => {
			if (settled) return;
			settled = true;
			socket.off('disconnect', onDisconnect);
			resolve(result);
		};
		const onDisconnect = () => finish('offline');
		socket.on('disconnect', onDisconnect);
		try {
			socket
				.timeout(SEND_TIMEOUT_MS)
				.emit('newMessage', { chatId: entry.chatId, message: entry.content, _id: entry._id }, (err: Error | null, res?: { ok?: boolean }) => {
					if (err) finish('offline');
					else finish(res?.ok ? 'ok' : 'rejected');
				});
		} catch {
			finish('offline');
		}
	});

/** Sends queued messages one at a time, in order, whenever the browser is online and the socket is connected. */
export const useOutboxSync = (socket: Socket | null, userId?: string) => {
	useEffect(() => {
		if (!socket || !userId) return;

		let running = false;
		let again = false;
		let stopped = false;

		const flush = async () => {
			if (stopped) return;
			if (running) {
				again = true;
				return;
			}
			if (!socket.connected) return;
			running = true;
			while (!stopped && socket.connected) {
				const head = readOutbox(userId)[0];
				if (!head || head.failed) break;
				const result = await sendEntry(socket, head);
				if (stopped) return;
				if (result === 'ok') {
					removeOutboxEntry(userId, head._id);
					continue;
				}
				if (result === 'rejected') setOutboxFailed(userId, head._id, true);
				break;
			}
			running = false;
			if (!stopped && again) {
				again = false;
				if (socket.connected) void flush();
			}
		};

		const requestFlush = () => void flush();
		socket.on('connect', requestFlush);
		window.addEventListener('online', requestFlush);
		window.addEventListener(OUTBOX_CHANGE_EVENT, requestFlush);
		void flush();

		return () => {
			stopped = true;
			socket.off('connect', requestFlush);
			window.removeEventListener('online', requestFlush);
			window.removeEventListener(OUTBOX_CHANGE_EVENT, requestFlush);
		};
	}, [socket, userId]);
};
