import { QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { App } from './App';
import { AuthProvider } from './context/AuthContext';
import "./index.css";

type AppQueryClient = {
	clear: () => void;
	[method: string]: unknown;
};
const queryRuntime = await import('@tanstack/react-query');
const QueryClient = (queryRuntime as unknown as {
	QueryClient: new (options?: { defaultOptions?: { queries?: { staleTime?: number } } }) => AppQueryClient;
}).QueryClient;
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
