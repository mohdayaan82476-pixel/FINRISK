import api from './api';
import { AuthResponse, User } from '../types';

let refreshInFlight: Promise<AuthResponse> | null = null;

export const authService = {
  login: async (email: string, password: string): Promise<AuthResponse> => {
    const response = await api.post<AuthResponse>('/auth/login', { email, password });
    return response.data;
  },

  register: async (email: string, fullName: string, password: string): Promise<AuthResponse> => {
    const response = await api.post<AuthResponse>('/auth/register', {
      email,
      full_name: fullName,
      password,
    });
    return response.data;
  },

  refresh: (): Promise<AuthResponse> => {
    if (!refreshInFlight) {
      refreshInFlight = api
        .post<AuthResponse>('/auth/refresh')
        .then((response) => response.data)
        .finally(() => {
          refreshInFlight = null;
        });
    }
    return refreshInFlight;
  },

  getCurrentUser: async (): Promise<User> => {
    const response = await api.get<User>('/auth/me');
    return response.data;
  },

  logout: async (): Promise<void> => {
    await api.post('/auth/logout');
  },

  getUsers: async (): Promise<User[]> => {
    const response = await api.get<User[]>('/auth/users');
    return response.data;
  },

  updateUserRole: async (
    userId: string,
    role: User['role'],
  ): Promise<User> => {
    const response = await api.patch<User>(`/auth/users/${encodeURIComponent(userId)}/role`, { role });
    return response.data;
  },
};
