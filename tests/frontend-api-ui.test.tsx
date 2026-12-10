// @vitest-environment happy-dom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('motion/react', () => {
  const stripMotionProps = (props: Record<string, any>) => {
    const { initial, animate, exit, transition, whileHover, whileTap, layout, ...rest } = props;
    return rest;
  };
  const cache = new Map<string, React.ForwardRefExoticComponent<any>>();
  const getTag = (tag: string) => {
    if (!cache.has(tag)) {
      cache.set(
        tag,
        React.forwardRef(({ children, ...props }: any, ref: any) =>
          React.createElement(tag, { ...stripMotionProps(props), ref }, children)
        )
      );
    }
    return cache.get(tag)!;
  };
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    motion: new Proxy(
      {},
      {
        get: (_target, prop: string) => getTag(prop),
      }
    ),
  };
});

import {
  apiRequest,
  ApiError,
  setAuthToken,
  getAuthToken,
  escapeCsvCell,
  formatDate,
  formatDateTime,
  formatRelativeTime,
} from '../src/lib/api';
import {
  Modal,
  StatCard,
  StatusTag,
  EmptyState,
  LoadingBlock,
  ToastViewport,
} from '../src/components/ui';
import { getNavItemsForUser, AppShell } from '../src/components/AppShell';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { LoginPage } from '../src/pages/LoginPage';
import { SettingsPage } from '../src/pages/NotificationsProfilePage';
import type { User } from '../src/types';

// Minimal EventSource stub for happy-dom tests that mount AuthProvider
class StubEventSource {
  addEventListener = vi.fn();
  close = vi.fn();
}

const makeUser = (overrides: Partial<User> = {}): User => ({
  id: 'USR-TEST-1',
  email: 'admin@medtrust.demo',
  full_name: 'Dr. Kavita Rao',
  phone: '+91-40-5555-0001',
  designation: 'Chief Network Administrator',
  role: 'admin',
  is_primary_admin: true,
  hospital_id: null,
  hospital_name: null,
  status: 'Active',
  avatar_url: null,
  permissions: [],
  notification_prefs: {
    requests: true,
    transfers: true,
    lowStock: true,
    expiry: true,
    verifications: true,
  },
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('Frontend API Client, CSV Security & Formatting Utilities', () => {
  beforeEach(() => {
    setAuthToken(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('sends Bearer authorization header when token is set and parses JSON responses', async () => {
    setAuthToken('test-session-token-123');
    expect(getAuthToken()).toBe('test-session-token-123');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, count: 4 }),
    } as Response);

    const data = await apiRequest('/inventory', { method: 'GET' });
    expect(data).toEqual({ ok: true, count: 4 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/inventory',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-session-token-123',
          'Content-Type': 'application/json',
        }),
      })
    );
  });

  it('throws ApiError with HTTP status and message on non-OK responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Session expired or invalid' }),
    } as Response);

    await expect(apiRequest('/auth/me')).rejects.toThrow(ApiError);
    await expect(apiRequest('/auth/me')).rejects.toMatchObject({
      status: 401,
      message: 'Session expired or invalid',
    });
  });

  it('neutralizes CSV formula injection payloads while preserving negative numbers and quoting commas/quotes', () => {
    expect(escapeCsvCell('=SUM(A1:A10)')).toBe("'=SUM(A1:A10)");
    expect(escapeCsvCell('+cmd|"/C calc"!A0')).toBe(`"'+cmd|""/C calc""!A0"`);
    expect(escapeCsvCell('@HYPERLINK("http://evil")')).toBe(`"'@HYPERLINK(""http://evil"")"`);
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    // Plain negative quantities remain numeric
    expect(escapeCsvCell(-40)).toBe('-40');
    expect(escapeCsvCell('-12.5')).toBe('-12.5');
    // Standard quoting
    expect(escapeCsvCell('Sunrise, Hyderabad')).toBe('"Sunrise, Hyderabad"');
    expect(escapeCsvCell(null)).toBe('');
  });

  it('formats dates, timestamps, and relative times safely', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDate('invalid-date')).toBe('invalid-date');
    expect(formatDate('2026-06-15')).toMatch(/2026/);
    expect(formatRelativeTime(new Date(Date.now() - 15 * 1000).toISOString())).toBe('Just now');
    expect(formatRelativeTime(new Date(Date.now() - 10 * 60 * 1000).toISOString())).toBe('10m ago');
    expect(formatRelativeTime(new Date(Date.now() - 3 * 3600 * 1000).toISOString())).toBe('3h ago');
  });
});

describe('Accessible Core UI Components', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders Modal with dialog ARIA semantics and dismisses on Escape key', () => {
    const onClose = vi.fn();
    render(
      <Modal open={true} onClose={onClose} title="Confirm Transfer" subtitle="Review batch before dispatch">
        <p>Batch details</p>
      </Modal>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby');
    expect(dialog).toHaveAttribute('aria-describedby');
    expect(screen.getByText('Confirm Transfer')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports keyboard activation (Enter and Space) on interactive StatCard', () => {
    const onClick = vi.fn();
    render(<StatCard label="Critical Alerts" value={5} tone="critical" onClick={onClick} />);

    const card = screen.getByRole('button');
    expect(card).toHaveAttribute('tabindex', '0');

    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: ' ' });
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('renders StatusTag, EmptyState, LoadingBlock, and accessible ToastViewport alerts', () => {
    const onDismiss = vi.fn();
    render(
      <>
        <StatusTag status="Verified" />
        <StatusTag status="Critical" />
        <EmptyState title="No Records" description="Nothing found here." />
        <LoadingBlock rows={2} />
        <ToastViewport
          toasts={[
            { id: 't1', title: 'Inventory saved', tone: 'success' },
            { id: 't2', title: 'Session expired', tone: 'error' },
          ]}
          onDismiss={onDismiss}
        />
      </>
    );

    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('No Records')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Session expired');
    expect(screen.getByRole('status')).toHaveTextContent('Inventory saved');

    const dismissBtns = screen.getAllByRole('button', { name: 'Dismiss notification' });
    fireEvent.click(dismissBtns[0]);
    expect(onDismiss).toHaveBeenCalledWith('t1');
  });
});

describe('Role-Based Navigation & AppShell Accessibility', () => {
  afterEach(() => {
    cleanup();
  });

  it('computes accurate navigation routes per role and granular admin permissions', () => {
    const primaryAdminNav = getNavItemsForUser(makeUser({ role: 'admin', is_primary_admin: true }));
    expect(primaryAdminNav.some((i) => i.path === '/ai-intelligence')).toBe(true);
    expect(primaryAdminNav.some((i) => i.path === '/team')).toBe(true);
    expect(primaryAdminNav.some((i) => i.path === '/activity-logs')).toBe(true);

    const restrictedAdminNav = getNavItemsForUser(
      makeUser({
        role: 'admin',
        is_primary_admin: false,
        permissions: ['dashboard_access', 'view_reports'],
      })
    );
    expect(restrictedAdminNav.some((i) => i.path === '/dashboard')).toBe(true);
    expect(restrictedAdminNav.some((i) => i.path === '/reports')).toBe(true);
    expect(restrictedAdminNav.some((i) => i.path === '/team')).toBe(false);
    expect(restrictedAdminNav.some((i) => i.path === '/inventory')).toBe(false);

    const reviewerNav = getNavItemsForUser(makeUser({ role: 'reviewer', is_primary_admin: false }));
    expect(reviewerNav.some((i) => i.path === '/applications')).toBe(true);
    expect(reviewerNav.some((i) => i.path === '/ai-intelligence')).toBe(false);
    expect(reviewerNav.some((i) => i.path === '/inventory')).toBe(false);

    const hospitalNav = getNavItemsForUser(makeUser({ role: 'hospital', is_primary_admin: false }));
    expect(hospitalNav.some((i) => i.path === '/ai-intelligence')).toBe(true);
    expect(hospitalNav.some((i) => i.path === '/availability')).toBe(true);

    const pharmacistNav = getNavItemsForUser(makeUser({ role: 'pharmacist', is_primary_admin: false }));
    expect(pharmacistNav.some((i) => i.path === '/add-medicine')).toBe(true);
    expect(pharmacistNav.some((i) => i.path === '/stock-history')).toBe(true);
  });
});

describe('Login, Registration & Global Session Revocation UI Integration', () => {
  beforeEach(() => {
    setAuthToken(null);
    (globalThis as any).EventSource = StubEventSource;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it('announces invalid sign-in errors via role="alert" and toggles password visibility', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid email address or password.' }),
    } as Response);

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    );

    const emailInput = screen.getByLabelText('Email address');
    const pwdInput = screen.getByLabelText('Password');
    expect(pwdInput).toHaveAttribute('type', 'password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pwdInput).toHaveAttribute('type', 'text');

    fireEvent.change(emailInput, { target: { value: 'wrong@medtrust.demo' } });
    fireEvent.change(pwdInput, { target: { value: 'BadPass123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Invalid email address or password.');
    });
  });

  it('switches to hospital registration form and announces successful submission via role="status"', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        ok: true,
        hospitalId: 'HSP-NEW1',
        message: 'Registration submitted for manual reviewer verification.',
      }),
    } as Response);

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Register Hospital/i }));

    fireEvent.change(screen.getByLabelText(/Hospital Name/i), { target: { value: 'Nizam Care Hospital' } });
    fireEvent.change(screen.getByLabelText(/Registration Number/i), { target: { value: 'TS-REG-5501' } });
    fireEvent.change(screen.getByLabelText(/Contact Person/i), { target: { value: 'Dr. Anand Rao' } });
    fireEvent.change(screen.getByLabelText(/Phone Number/i), { target: { value: '+91-40-2323-9900' } });
    fireEvent.change(screen.getByLabelText(/Official Email/i), { target: { value: 'nizam@medtrust.demo' } });
    fireEvent.change(screen.getByLabelText(/Account Password/i), { target: { value: 'StrongPass@2026' } });
    fireEvent.change(screen.getByLabelText(/Street Address/i), { target: { value: '12 Jubilee Hills, Hyderabad' } });

    fireEvent.click(screen.getByRole('button', { name: /Submit for Manual Review/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Registration submitted for manual reviewer verification.'
      );
    });
  });

  it('enforces explicit REVOKE ALL SESSIONS confirmation in SettingsPage for primary admin and renders skip-to-content in AppShell', async () => {
    const adminUser = makeUser({ role: 'admin', is_primary_admin: true });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/login')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ token: 'admin-tok-999', user: adminUser }),
        } as Response;
      }
      if (url.endsWith('/api/notifications')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ notifications: [], unreadCount: 0 }),
        } as Response;
      }
      if (url.endsWith('/api/admin/sessions/summary')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ activeSessionCount: 3, affectedUserCount: 3, totalStoredSessions: 3 }),
        } as Response;
      }
      if (url.endsWith('/api/admin/sessions/revoke-all')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, revokedSessionsCount: 3, affectedUsersCount: 3, requiresFreshLogin: true }),
        } as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    });

    function Harness() {
      const [signedIn, setSignedIn] = React.useState(false);
      return (
        <AuthProvider>
          {!signedIn ? (
            <AutoLogin onDone={() => setSignedIn(true)} />
          ) : (
            <AppShell currentPath="/settings" onNavigate={() => {}}>
              <SettingsPage />
            </AppShell>
          )}
        </AuthProvider>
      );
    }

    function AutoLogin({ onDone }: { onDone: () => void }) {
      const { login } = useAuth();
      React.useEffect(() => {
        login('admin@medtrust.demo', 'MedTrust@Admin2026').then(onDone);
      }, [login, onDone]);
      return null;
    }

    render(<Harness />);

    // Wait for AppShell + SettingsPage to render
    await waitFor(() => {
      expect(screen.getByText('Administrator Global Session Revocation')).toBeInTheDocument();
    });

    // Skip to main content link and aria-current="page" exist in AppShell
    expect(screen.getByText('Skip to main content')).toHaveAttribute('href', '#main-content');
    const activeSettingsBtn = screen.getByRole('button', { name: 'Settings' });
    expect(activeSettingsBtn).toHaveAttribute('aria-current', 'page');

    // Open revocation confirmation modal
    fireEvent.click(screen.getByRole('button', { name: /Revoke All Active Sessions/i }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();

    // Confirm submit button stays disabled until exact phrase is entered
    const confirmInput = screen.getByLabelText(/REVOKE ALL SESSIONS/i);
    const submitBtn = dialog.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submitBtn).toBeDisabled();

    fireEvent.change(confirmInput, { target: { value: 'REVOKE ALL SESSIONS' } });
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/sessions/revoke-all',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });
});
