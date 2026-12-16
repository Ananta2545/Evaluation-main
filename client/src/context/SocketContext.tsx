import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { SERVER_URL } from '~/lib/api';
import { useAuth } from './AuthContext';

interface OfflinePartner {
	userId: string;
	lastSeenAt: string | null;
}

type Presence = { online: true } | { online: false; lastSeenAt: string | null };

interface SocketValue {
	socket: Socket | null;
	connected: boolean;
	presence: ReadonlyMap<string, Presence>;
}

const SocketContext = createContext<SocketValue>({ socket: null, connected: false, presence: new Map() });

export const SocketProvider = ({ children }: { children: ReactNode }) => {
	const { token, user } = useAuth();
	const [socket, setSocket] = useState<Socket | null>(null);
	const [connected, setConnected] = useState(false);
	const [presence, setPresence] = useState<Map<string, Presence>>(new Map());

	useEffect(() => {
		if (!token || !user) return;
		const s = io(SERVER_URL || undefined, { auth: { token }, transports: ['websocket', 'polling'] });
		s.on('connect', () => setConnected(true));
		s.on('disconnect', () => {
			setConnected(false);
			setPresence(new Map());
		});
		s.on('onlineUsers', (ids: string[], offline: OfflinePartner[] = []) => {
			const snapshot = new Map<string, Presence>();
			for (const id of ids) snapshot.set(id, { online: true });
			for (const { userId, lastSeenAt } of offline) snapshot.set(userId, { online: false, lastSeenAt });
			// A live event can arrive while the server is still fetching this snapshot.
			setPresence((live) => new Map([...snapshot, ...live]));
		});
		s.on('isOnline', ({ userId, ...status }: { userId: string } & Presence) => {
			setPresence((prev) => new Map(prev).set(userId, status));
		});
		setSocket(s);
		return () => {
			s.removeAllListeners();
			s.close();
			setSocket(null);
			setConnected(false);
			setPresence(new Map());
		};
	}, [token, user?._id]); // eslint-disable-line react-hooks/exhaustive-deps

	return <SocketContext.Provider value={{ socket, connected, presence }}>{children}</SocketContext.Provider>;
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
