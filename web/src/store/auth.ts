import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { AuthConfig, AuthUser } from '../types';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  config: AuthConfig | null;
  expired: boolean;
  load: () => Promise<void>;
  setUser: (user: AuthUser) => void;
  markExpired: () => void;
  clearExpired: () => void;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  config: null,
  expired: false,

  load: async () => {
    const [config, user] = await Promise.all([
      api.authConfig().catch(() => null),
      api.me().catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
    ]).catch(() => [null, null] as const);
    set({ config: config ?? get().config, user, status: user ? 'authenticated' : 'anonymous', expired: false });
  },

  setUser: (user) => set({ user, status: 'authenticated', expired: false }),
  markExpired: () => {
    if (get().status === 'authenticated') set({ expired: true });
  },
  clearExpired: () => set({ expired: false }),
}));
