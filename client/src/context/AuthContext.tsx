import axios from 'axios';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getToken, setToken } from '~/lib/api';
import type { User } from '~/types';

const USER_KEY = 'vedaz-chat-user';

const readCachedUser = (): User | null => {
	try {
		const raw = localStorage.getItem(USER_KEY);
		return raw ? (JSON.parse(raw) as User) : null;
	} catch {
		return null;
	}
};

const writeCachedUser = (user: User | null) => {
	try {
		if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
		else localStorage.removeItem(USER_KEY);
	} catch {
		/* storage unavailable */
	}
};

interface AuthValue {
	user: User | null;
	loading: boolean;
	token: string | null;
	login: (email: string, password: string) => Promise<void>;
	register: (name: string, email: string, password: string) => Promise<void>;
	logout: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
	const queryClient = useQueryClient();
	const initialToken = getToken();
	const cachedUser = initialToken ? readCachedUser() : null;
	const [token, setTokenState] = useState<string | null>(initialToken);
	const [user, setUser] = useState<User | null>(cachedUser);
	const [loading, setLoading] = useState<boolean>(!!initialToken && !cachedUser);

	const start = useCallback((nextToken: string, nextUser: User) => {
		setToken(nextToken);
		writeCachedUser(nextUser);
		setTokenState(nextToken);
		setUser(nextUser);
	}, []);

	const logout = useCallback(() => {
		setToken(null);
		writeCachedUser(null);
		setTokenState(null);
		setUser(null);
		queryClient.clear();
	}, [queryClient]);

	// Verify saved login; keep cached user on network/offline errors so reloads in airplane mode stay signed in
	useEffect(() => {
		if (!token) return;
		const verify = () =>
			api
				.get('/auth/me')
				.then(({ data }) => {
					writeCachedUser(data.user);
					setUser(data.user);
				})
				.catch((err) => {
					const status = axios.isAxiosError(err) ? err.response?.status : undefined;
					if (status === 401 || status === 403 || !readCachedUser()) logout();
				})
				.finally(() => setLoading(false));

		verify();
		const onOnline = () => {
			if (getToken()) void verify();
		};
		window.addEventListener('online', onOnline);
		return () => window.removeEventListener('online', onOnline);
	}, [token, logout]);

	const value = useMemo<AuthValue>(
		() => ({
			user,
			token,
			loading,
			logout,
			login: async (email, password) => {
				const { data } = await api.post('/auth/login', { email, password });
				start(data.token, data.user);
			},
			register: async (name, email, password) => {
				const { data } = await api.post('/auth/register', { name, email, password });
				start(data.token, data.user);
			},
		}),
		[user, token, loading, logout, start]
	);

	return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
	const ctx = useContext(AuthContext);
	if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
	return ctx;
};
