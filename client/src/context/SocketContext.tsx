import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { SERVER_URL } from '~/lib/api';
import { flushOutbox } from '~/utils/outbox';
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
	const [socketConnected, setSocketConnected] = useState(false);
	const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
	const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());

	useEffect(() => {
		if (!token || !user) return;
		const userId = user._id;
		const s = io(SERVER_URL || undefined, { auth: { token }, transports: ['websocket', 'polling'] });
		s.on('connect', () => {
			setSocketConnected(true);
			void flushOutbox(s, userId);
		});
		s.on('disconnect', () => setSocketConnected(false));
		s.on('onlineUsers', (ids: string[]) => setOnlineUsers(new Set(ids)));
		s.on('isOnline', ({ userId: id, online }: { userId: string; online: boolean }) =>
			setOnlineUsers((prev) => {
				const next = new Set(prev);
				if (online) next.add(id);
				else next.delete(id);
				return next;
			})
		);

		const onOnline = () => {
			setBrowserOnline(true);
			if (s.connected) void flushOutbox(s, userId);
			else s.connect();
		};
		// Tear down half-open sockets immediately when the browser goes offline so reconnect + flush runs cleanly without a reload
		const onOffline = () => {
			setBrowserOnline(false);
			if (s.connected) s.disconnect();
		};
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);

		setSocket(s);
		return () => {
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
			s.removeAllListeners();
			s.close();
			setSocket(null);
			setSocketConnected(false);
			setOnlineUsers(new Set());
		};
	}, [token, user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

	const connected = socketConnected && browserOnline;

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
