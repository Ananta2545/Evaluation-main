import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { App } from './App';
import { AuthProvider } from './context/AuthContext';
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

// Register a lightweight network-first service worker so reloading offline opens the app instead of ERR_INTERNET_DISCONNECTED
if ('serviceWorker' in navigator) {
	navigator.serviceWorker
		.register('/sw.js')
		.then(() => navigator.serviceWorker.ready)
		.then((reg) => {
			const urls = [
				'/',
				...performance
					.getEntriesByType('resource')
					.map((entry) => entry.name)
					.filter((name) => name.startsWith(window.location.origin)),
			];
			(reg.active || navigator.serviceWorker.controller)?.postMessage({ type: 'WARM_CACHE', urls });
		})
		.catch(() => {});
}

ReactDOM.createRoot(document.getElementById('root')!).render(
	<React.StrictMode>
		<QueryClientProvider client={queryClient}>
			<BrowserRouter>
				<AuthProvider>
					<App />
					<Toaster position='top-center' richColors />
				</AuthProvider>
			</BrowserRouter>
		</QueryClientProvider>
	</React.StrictMode>
);
