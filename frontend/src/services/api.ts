import axios from 'axios';
import { useAuthStore } from '../context/AuthContext';
import { signInUrl } from '../utils/signInDestination';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle auth errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const auth = useAuthStore.getState();
    if (error.response?.status === 401 && error.config?.url !== '/auth/login' && auth.isAuthenticated
      && error.config?.headers?.Authorization === `Bearer ${auth.token}`) {
      auth.logout();
      if (!window.location.pathname.startsWith('/dashboard')) {
        window.location.replace(signInUrl(window.location.pathname, window.location.search));
      }
    }
    return Promise.reject(error);
  }
);

export default api;
