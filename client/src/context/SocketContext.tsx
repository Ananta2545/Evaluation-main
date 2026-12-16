import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { SERVER_URL } from '~/lib/api';
import { useAuth } from './AuthContext';

export interface UserPresence {
	online: boolean;
	lastSeenAt?: string | null;
}

interface SocketValue {
	socket: Socket | null;
	connected: boolean;
	/** ids of the people (that you chat with) who have the app open right now */
	onlineUsers: Set<string>;
	/** live presence overrides per partner from socket events */
	presence: Record<string, UserPresence>;
}

const SocketContext = createContext<SocketValue>({ socket: null, connected: false, onlineUsers: new Set(), presence: {} });

export const SocketProvider = ({ children }: { children: ReactNode }) => {
	const { token, user } = useAuth();
	const [socket, setSocket] = useState<Socket | null>(null);
	const [connected, setConnected] = useState(false);
	const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
	const [presence, setPresence] = useState<Record<string, UserPresence>>({});

	useEffect(() => {
		if (!token || !user) return;
		const s = io(SERVER_URL || undefined, { auth: { token }, transports: ['websocket', 'polling'] });
		s.on('connect', () => setConnected(true));
		s.on('disconnect', () => setConnected(false));
		s.on('onlineUsers', (ids: string[]) => {
			const nextOnline = new Set(ids);
			setOnlineUsers(nextOnline);
			setPresence((prev) => {
				const next: Record<string, UserPresence> = {};
				for (const [id, entry] of Object.entries(prev)) {
					next[id] = nextOnline.has(id) ? { online: true } : { ...entry, online: false };
				}
				for (const id of ids) next[id] = { online: true };
				return next;
			});
		});
		s.on('isOnline', ({ userId, online, lastSeenAt }: { userId: string; online: boolean; lastSeenAt?: string }) => {
			setOnlineUsers((prev) => {
				const next = new Set(prev);
				if (online) next.add(userId);
				else next.delete(userId);
				return next;
			});
			setPresence((prev) => ({
				...prev,
				[userId]: online ? { online: true } : { online: false, lastSeenAt: lastSeenAt ?? prev[userId]?.lastSeenAt },
			}));
		});
		setSocket(s);
		return () => {
			s.removeAllListeners();
			s.close();
			setSocket(null);
			setConnected(false);
			setOnlineUsers(new Set());
			setPresence({});
		};
	}, [token, user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

	return <SocketContext.Provider value={{ socket, connected, onlineUsers, presence }}>{children}</SocketContext.Provider>;
};

export const useSocket = () => useContext(SocketContext);

/** Listens to a socket event for as long as the component is mounted. The handler may change on every render. */
export const useSocketEvent = <T,>(event: string, handler: (payload: T) => void) => {
	const { socket } = useSocket();
	const saved = useRef(handler);
	saved.current = handler;
	useEffect(() => {
		if (!socket) return;
		const listener = (payload: T) => saved.current(payload);
		socket.on(event, listener);
		return () => {
			socket.off(event, listener);
		};
	}, [socket, event]);
};
