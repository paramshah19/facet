import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LoginBody, SignupBody, User } from '@facet/shared';
import { api, ApiRequestError } from './api';

interface AuthContextValue {
  user: User | null;
  /** True until the first /auth/me check finishes. */
  loading: boolean;
  login(body: LoginBody): Promise<void>;
  signup(body: SignupBody): Promise<void>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api.get<{ user: User }>('/auth/me');
      setUser(res.user);
    } catch (e) {
      if (!(e instanceof ApiRequestError && e.status === 401)) console.error(e);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      refresh,
      async login(body) {
        const res = await api.post<{ user: User }>('/auth/login', body);
        setUser(res.user);
      },
      async signup(body) {
        const res = await api.post<{ user: User }>('/auth/signup', body);
        setUser(res.user);
      },
      async logout() {
        await api.post('/auth/logout');
        setUser(null);
      },
    }),
    [user, loading, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
