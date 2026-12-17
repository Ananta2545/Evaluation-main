import axios from 'axios';
import type { Message } from '../types';

// In development, Vite proxies API requests to the server (same origin).
// For a production build served from another origin, set VITE_API_URL at build time.
export const SERVER_URL: string = import.meta.env.VITE_API_URL || '';

const TOKEN_KEY = 'vedaz-chat-token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export const setToken = (token: string | null) =>
	token
		? localStorage.setItem(TOKEN_KEY, token)
		: localStorage.removeItem(TOKEN_KEY);

/** Files are served by the server: turn "/uploads/x.png" into a URL the browser can load */
export const fileUrl = (url: string) =>
	url.startsWith('http') || url.startsWith('blob:')
		? url
		: `${SERVER_URL}${url}`;

export const api = axios.create({
	baseURL: `${SERVER_URL}/api`,
});

api.interceptors.request.use((config) => {
	const token = getToken();
	if (token) config.headers.Authorization = `Bearer ${token}`;
	return config;
});

export const errorMessage = (err: unknown, fallback = 'Something went wrong') =>
	(axios.isAxiosError(err) && err.response?.data?.message) ||
	(err instanceof Error && err.message) ||
	fallback;

// Edit an existing message
export const editMessage = async (
	chatId: string,
	messageId: string,
	content: string
): Promise<Message> => {
	const { data } = await api.patch<{
		success: boolean;
		message: Message;
	}>(`/messages/${chatId}/${messageId}`, {
		content,
	});

	return data.message;
};