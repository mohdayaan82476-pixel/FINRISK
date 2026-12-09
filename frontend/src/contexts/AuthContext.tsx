import React, { createContext, useContext, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { User } from '../types';
import api, { setAccessToken } from '../services/api';
import { authService } from '../services/authService';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isAnalyst: boolean;
  loading: boolean;
  login: (token: string, userData: User) => void;
  logout: () => Promise<void>;
  updateUser: (user: User) => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const handleExpiredSession = () => {
      setAccessToken(null);
      setToken(null);
      setUser(null);
    };

    window.addEventListener('finrisk:auth-expired', handleExpiredSession);
    localStorage.removeItem('finrisk_token');
    localStorage.removeItem('finrisk_user');

    const restoreSession = async () => {
      try {
        const response = await authService.refresh();
        if (active) {
          setAccessToken(response.access_token);
          setToken(response.access_token);
          setUser(response.user);
        }
      } catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 401) {
          console.error('Could not restore the sign-in session.');
        }
        setAccessToken(null);
        if (active) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void restoreSession();
    return () => {
      active = false;
      window.removeEventListener('finrisk:auth-expired', handleExpiredSession);
    };
  }, []);

  const login = (newToken: string, userData: User) => {
    setAccessToken(newToken);
    setToken(newToken);
    setUser(userData);
  };

  const logout = async () => {
    try {
      if (token) await authService.logout();
    } finally {
      setAccessToken(null);
      setToken(null);
      setUser(null);
    }
  };

  const updateUser = (updatedUser: User) => {
    setUser(updatedUser);
  };

  const refreshUser = async () => {
    const response = await api.get<User>('/auth/me');
    setUser(response.data);
  };

  const value: AuthContextType = {
    user,
    token,
    isAuthenticated: !!token && !!user,
    isAdmin: user?.role === 'admin',
    isAnalyst: user?.role === 'admin' || user?.role === 'risk_analyst' || user?.role === 'user',
    loading,
    login,
    logout,
    updateUser,
    refreshUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
