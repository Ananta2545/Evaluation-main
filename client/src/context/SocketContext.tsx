import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { SERVER_URL } from '~/lib/api';
import { useAuth } from './AuthContext';

interface SocketValue {
	socket: Socket | null;
	connected: boolean;
	/** ids of the people (that you chat with) who have the app open right now */
	onlineUsers: Set<string>;
}

const SocketContext = createContext<SocketValue>({ socket: null, connected: false, onlineUsers: new Set() });

export const SocketProvider = ({ children }: { children: ReactNode }) => {
	const { token, user } = useAuth();
	const [socket, setSocket] = useState<Socket | null>(null);
	const [connected, setConnected] = useState(false);
	const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());

	useEffect(() => {
		if (!token || !user) return;
		const s = io(SERVER_URL || undefined, { auth: { token }, transports: ['websocket', 'polling'] });
		// A browser can go offline before the socket heartbeat detects a lost connection.
		const syncConnection = () => setConnected(s.connected && navigator.onLine);
		window.addEventListener('offline', syncConnection);
		window.addEventListener('online', syncConnection);
		s.on('connect', syncConnection);
		s.on('disconnect', () => setConnected(false));
		s.on('onlineUsers', (ids: string[]) => setOnlineUsers(new Set(ids)));
		s.on('isOnline', ({ userId, online }: { userId: string; online: boolean }) =>
			setOnlineUsers((prev) => {
				const next = new Set(prev);
				if (online) next.add(userId);
				else next.delete(userId);
				return next;
			})
		);
		setSocket(s);
		return () => {
			window.removeEventListener('offline', syncConnection);
			window.removeEventListener('online', syncConnection);
			s.removeAllListeners();
			s.close();
			setSocket(null);
			setConnected(false);
			setOnlineUsers(new Set());
		};
	}, [token, user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

	return <SocketContext.Provider value={{ socket, connected, onlineUsers }}>{children}</SocketContext.Provider>;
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
