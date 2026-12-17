import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { App } from './App';
import { AuthProvider } from './context/AuthContext';
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000 } } });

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

if ('serviceWorker' in navigator) {
	void navigator.serviceWorker.register('/outbox-offline.js').catch(() => {
		console.warn('Offline navigation is unavailable');
	});
}
