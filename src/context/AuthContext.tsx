import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, setAuthToken, getAuthToken } from '../lib/api';
import type { AdminPermission, NotificationItem, User } from '../types';

interface ToastMessage {
  id: string;
  title: string;
  tone: 'success' | 'error' | 'info';
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearSessionLocally: (notice?: string) => void;
  refreshUser: () => Promise<void>;
  hasPermission: (perm: AdminPermission) => boolean;
  notifications: NotificationItem[];
  unreadCount: number;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  syncVersion: number;
  triggerSync: () => void;
  notify: (title: string, tone?: 'success' | 'error' | 'info') => void;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [syncVersion, setSyncVersion] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((title: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, title, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const triggerSync = useCallback(() => {
    setSyncVersion((v) => v + 1);
  }, []);

  const refreshNotifications = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const data = await apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>('/notifications');
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // ignore transient errors
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const data = await apiRequest<{ user: User }>('/auth/me');
      setUser(data.user);
    } catch {
      setAuthToken(null);
      setUser(null);
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      setLoading(true);
      try {
        const data = await apiRequest<{ token: string; user: User }>('/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        setAuthToken(data.token);
        setUser(data.user);
        setSyncVersion((v) => v + 1);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const clearSessionLocally = useCallback(
    (notice?: string) => {
      setAuthToken(null);
      setUser(null);
      setNotifications([]);
      setUnreadCount(0);
      window.history.pushState({}, '', '/login');
      if (notice) {
        notify(notice, 'info');
      }
    },
    [notify]
  );

  const logout = useCallback(async () => {
    try {
      if (getAuthToken()) {
        await apiRequest('/auth/logout', { method: 'POST' });
      }
    } catch {
      // ignore
    }
    clearSessionLocally();
  }, [clearSessionLocally]);

  const hasPermission = useCallback(
    (perm: AdminPermission) => {
      if (!user) return false;
      if (user.role !== 'admin') return false;
      if (user.is_primary_admin) return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  const markNotificationRead = useCallback(
    async (id: string) => {
      await apiRequest(`/notifications/${id}/read`, { method: 'PATCH' });
      await refreshNotifications();
    },
    [refreshNotifications]
  );

  const markAllNotificationsRead = useCallback(async () => {
    await apiRequest('/notifications/read-all', { method: 'POST' });
    await refreshNotifications();
  }, [refreshNotifications]);

  // Connect to Server-Sent Events when signed in for real-time sync across hospitals & roles
  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    refreshNotifications();

    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('medtrust', () => {
      setSyncVersion((v) => v + 1);
      refreshNotifications();
      refreshUser();
    });
    es.addEventListener('session_revoked', () => {
      es.close();
      clearSessionLocally('All active sessions were revoked by an administrator. Please sign in again.');
    });

    // Fallback light polling every 25s
    const poll = setInterval(() => {
      refreshNotifications();
    }, 25000);

    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [user?.id, refreshNotifications, refreshUser, clearSessionLocally]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        clearSessionLocally,
        refreshUser,
        hasPermission,
        notifications,
        unreadCount,
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        syncVersion,
        triggerSync,
        notify,
        toasts,
        dismissToast,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
