import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { ShieldCheck, Lock, Mail, User, ArrowRight, AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { authService } from '../services/authService';
import { useTheme } from '../contexts/ThemeContext';
import { Sun, Moon } from 'lucide-react';

export const RegisterPage: React.FC = () => {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      setError('Full legal name is required.');
      return;
    }
    if (!trimmedEmail) {
      setError('Email address is required.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError('Password must not exceed 72 UTF-8 bytes.');
      return;
    }

    setError('');
    setLoading(true);

    try {
      const data = await authService.register(trimmedEmail, trimmedName, password);
      login(data.access_token, data.user);
      navigate('/');
    } catch (err: unknown) {
      let message = 'Registration failed. Please try again.';
      if (isAxiosError(err)) {
        const detail = err.response?.data?.detail;
        if (typeof detail === 'string') {
          message = detail;
        } else if (Array.isArray(detail) && detail.length > 0) {
          const firstMsg = detail[0]?.msg;
          if (typeof firstMsg === 'string') {
            message = firstMsg.replace(/^Value error,\s*/i, '');
          }
        } else if (!err.response || err.response.status >= 502) {
          message = 'Could not reach the server. Make sure the backend is running, then try again.';
        }
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page min-h-screen flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative">
      {/* Theme Toggle Top Right */}
      <div className="absolute top-6 right-6">
        <button
          onClick={toggleTheme}
          className="p-2 rounded-xl text-fintech-muted hover:text-fintech-text hover:bg-slate-100 dark:hover:bg-slate-800 border border-fintech-border transition-all"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
        </button>
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex justify-center">
          <div className="w-12 h-12 rounded-2xl bg-fintech-accent flex items-center justify-center text-white shadow-fintech">
            <ShieldCheck className="w-7 h-7 text-white" />
          </div>
        </div>
        <h2 className="mt-4 text-center text-2xl font-bold tracking-tight text-fintech-text">
          Create FinRisk Account
        </h2>
        <p className="mt-1 text-center text-xs text-fintech-muted">
          Set up access to your risk and compliance workspace
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4">
        <div className="auth-card bg-fintech-card py-8 px-6 sm:px-10 border border-fintech-border rounded-2xl">
          {error && (
            <div role="alert" className="mb-5 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <p className="text-xs text-rose-700 dark:text-rose-300 font-medium">{error}</p>
            </div>
          )}

          <form className="space-y-4" onSubmit={handleSubmit}>
            <div>
              <label className="block text-xs font-semibold text-fintech-text mb-1.5">
                Full Legal Name
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-fintech-muted">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Alex Morgan"
                  required
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent focus:border-fintech-accent transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-fintech-text mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-fintech-muted">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex.morgan@finrisk.ai"
                  required
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent focus:border-fintech-accent transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-fintech-text mb-1.5">
                Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-fintech-muted">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  required
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent focus:border-fintech-accent transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-fintech-text mb-1.5">
                Confirm Password
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-fintech-muted">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  required
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-fintech-bg border border-fintech-border text-fintech-text placeholder-fintech-muted focus:outline-hidden focus:ring-1 focus:ring-fintech-accent focus:border-fintech-accent transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-fintech-accent hover:bg-fintech-accentHover transition-colors shadow-xs disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Creating Account...
                </>
              ) : (
                <>
                  Complete Registration
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-fintech-muted">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-fintech-accent hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};
