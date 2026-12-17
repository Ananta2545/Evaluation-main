import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useAuth } from './AuthContext';
import { useSocket, useSocketEvent } from './SocketContext';
import { enqueue, listPending, updatePending, type StoredText } from '~/lib/outbox';
import { getToken } from '~/lib/api';
import { makeMessageId } from '~/utils/messages';
import type { Message } from '~/types';

interface Outbox {
	items: StoredText[];
	send: (chatId: string, content: string) => Promise<boolean>;
	retry: (id: string) => void;
}

type Ack = { ok: boolean; retryable?: boolean; error?: string };
const Context = createContext<Outbox | null>(null);

export function useOutbox() {
	const value = useContext(Context);
	if (!value) throw new Error('Missing OutboxProvider');
	return value;
}

export function OutboxProvider({ children }: { children: ReactNode }) {
	const { user, token } = useAuth();
	const { socket, connected } = useSocket();
	const owner = user?._id ?? '';
	const [items, setItems] = useState<StoredText[]>([]);
	const channel = useRef<BroadcastChannel | null>(null);
	const wake = useRef<() => void>(() => {});
	const revision = useRef(0);

	const refresh = useCallback(async () => {
		const version = ++revision.current;
		const rows = await listPending(owner);
		if (version === revision.current) setItems(rows);
	}, [owner]);

	const changed = useCallback(() => {
		channel.current?.postMessage('changed');
		wake.current();
		void refresh().catch(() => toast.error('Could not read pending messages'));
	}, [refresh]);

	useEffect(() => {
		if (!owner) return;
		const bus = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('outbox-' + owner);
		channel.current = bus;
		const sync = () => {
			void refresh().catch(() => toast.error('Could not read pending messages'));
			wake.current();
		};
		if (bus) bus.onmessage = sync;
		window.addEventListener('focus', sync);
		sync();
		return () => {
			window.removeEventListener('focus', sync);
			channel.current = null;
			bus?.close();
			revision.current++;
		};
	}, [owner, refresh]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.sender !== owner) return;
		void updatePending(owner, msg._id, 'remove').then(refresh).catch(() => toast.error('Could not update outbox'));
	});

	useEffect(() => {
		if (!socket || !connected || !owner || !token) return;
		let stopped = false;
		let running = false;
		let again = false;
		let delay = 1000;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const active = () => !stopped && navigator.onLine && socket.connected && getToken() === token;

		async function drain() {
			while (active()) {
				const row = (await listPending(owner)).find((item) => !item.failed);
				if (!row || !active()) return;
				const payload = { chatId: row.chatId, message: row.content, _id: row.id };
				const ack = await new Promise<Ack | undefined>((resolve) => {
					socket!.timeout(10000).emit('newMessage', payload, (err: Error | null, result?: Ack) => resolve(err ? undefined : result));
				});
				if (!active()) return;
				if (!ack || (!ack.ok && ack.retryable !== false)) throw new Error('Retry later');
				await updatePending(owner, row.id, ack.ok ? 'remove' : 'fail');
				if (!ack.ok) toast.error(ack.error || 'Message rejected');
				delay = 1000;
				changed();
			}
		}

		function start() {
			if (!active() || timer) return;
			if (running) { again = true; return; }
			running = true;
			again = false;
			// Only one tab drains an account at a time. The server also accepts safe replays.
			const work = navigator.locks ? navigator.locks.request('vedaz-send-' + owner, drain) : drain();
			void work.catch(() => {
				if (!active()) return;
				timer = setTimeout(() => { timer = undefined; start(); }, delay);
				delay = Math.min(delay * 2, 30000);
			}).finally(() => {
				running = false;
				if (again) start();
			});
		}
		wake.current = start;
		start();
		return () => {
			stopped = true;
			clearTimeout(timer);
			wake.current = () => {};
		};
	}, [socket, connected, owner, token, changed]);

	async function send(chatId: string, text: string) {
		const content = text.trim();
		if (!content || !owner || !token || token !== getToken()) return false;
		if (content.length > 4000) {
			toast.error('Messages can contain up to 4000 characters');
			return false;
		}
		try {
			await enqueue({ id: makeMessageId(), userId: owner, chatId, content, createdAt: new Date().toISOString() });
			changed();
			return true;
		} catch {
			toast.error('Could not save the message on this device. Your draft is still here.');
			return false;
		}
	}

	function retry(id: string) {
		void updatePending(owner, id, 'retry').then(changed).catch(() => toast.error('Could not retry'));
	}

	return <Context.Provider value={{ items: items.filter((row) => row.userId === owner), send, retry }}>{children}</Context.Provider>;
}
