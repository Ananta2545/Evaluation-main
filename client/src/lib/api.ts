
import axios from 'axios';

// Production backend URL
export const SERVER_URL = 'https://evaluation-main-6sjk.onrender.com';

const TOKEN_KEY = 'vedaz-chat-token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export const setToken = (token: string | null) =>
  token
    ? localStorage.setItem(TOKEN_KEY, token)
    : localStorage.removeItem(TOKEN_KEY);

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

export const errorMessage = (
  err: unknown,
  fallback = 'Something went wrong'
) =>
  (axios.isAxiosError(err) && err.response?.data?.message) ||
  (err instanceof Error && err.message) ||
  fallback;
