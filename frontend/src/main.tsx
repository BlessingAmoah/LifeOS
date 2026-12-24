import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter } from 'react-router-dom';
import App, { appRoutes } from './App';
import { useAuthStore } from './context/AuthContext';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
const router = createBrowserRouter(appRoutes);
useAuthStore.subscribe((next, previous) => {
  if (next.user?.id !== previous.user?.id || (previous.isAuthenticated && !next.isAuthenticated)) queryClient.clear();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App router={router} />
    </QueryClientProvider>
  </React.StrictMode>
);
