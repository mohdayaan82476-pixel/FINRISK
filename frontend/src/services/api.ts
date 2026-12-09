import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';
let accessToken: string | null = null;
let refreshInFlight: Promise<string> | null = null;

declare module 'axios' {
  interface AxiosRequestConfig {
    _retry?: boolean;
  }
}

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    if (accessToken) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const config = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined;
    const requestUrl = config?.url || '';
    const isAuthBootstrapRequest = /\/auth\/(login|register|refresh)$/.test(requestUrl);
    if (error.response?.status !== 401 || !config || config._retry || isAuthBootstrapRequest) {
      return Promise.reject(error);
    }

    config._retry = true;
    try {
      if (!refreshInFlight) {
        const refreshUrl = `${API_BASE_URL.replace(/\/$/, '')}/auth/refresh`;
        refreshInFlight = axios
          .post<{ access_token: string }>(refreshUrl, null, { withCredentials: true })
          .then((response) => {
            setAccessToken(response.data.access_token);
            return response.data.access_token;
          })
          .finally(() => {
            refreshInFlight = null;
          });
      }

      const newToken = await refreshInFlight;
      config.headers.Authorization = `Bearer ${newToken}`;
      return api(config);
    } catch (refreshError) {
      setAccessToken(null);
      window.dispatchEvent(new Event('finrisk:auth-expired'));
      if (window.location.pathname !== '/login' && window.location.pathname !== '/register') {
        window.location.assign('/login');
      }
      return Promise.reject(refreshError);
    }
  }
);

export default api;
