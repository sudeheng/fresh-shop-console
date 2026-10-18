import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { authApi, http, type LoginResult } from '../api';

type User = LoginResult['user'];

interface AuthState {
  user: User | null;
  ready: boolean;
  login: (merchantCode: string, username: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const me = await authApi.me();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 401 时统一跳回登录页
  useEffect(() => {
    const id = http.interceptors.response.use(
      (r) => r,
      (err) => {
        if (err?.status === 401 && window.location.pathname !== '/login') {
          setUser(null);
          window.location.href = '/login';
        }
        return Promise.reject(err);
      }
    );
    return () => http.interceptors.response.eject(id);
  }, []);

  const login = useCallback(async (merchantCode: string, username: string, password: string) => {
    const res = await authApi.login({ merchantCode, username, password });
    setUser(res.user);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const can = useCallback(
    (permission: string) => (user ? user.permissions.includes(permission) : false),
    [user]
  );

  const value = useMemo<AuthState>(() => ({ user, ready, login, logout, can, refresh }), [user, ready, login, logout, can, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return ctx;
}

export const ROLE_LABEL: Record<string, string> = { OWNER: '老板', MANAGER: '店长', CLERK: '店员' };
