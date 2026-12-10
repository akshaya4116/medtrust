import React, { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  LayoutDashboard,
  Building2,
  Users,
  UserCheck,
  Network,
  Package,
  ClipboardList,
  Truck,
  Map as MapIcon,
  BarChart3,
  Bell,
  UserPlus,
  Activity,
  UserCircle,
  Settings,
  FileCheck2,
  FileSearch,
  ShieldCheck,
  ArrowDownLeft,
  ArrowUpRight,
  PlusCircle,
  History,
  RefreshCw,
  Search,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ChevronRight,
  BrainCircuit,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Avatar } from './ui';
import { formatRelativeTime } from '../lib/api';
import type { AdminPermission, User } from '../types';

export interface NavItem {
  path: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  requiredPerm?: AdminPermission;
}

export function getNavItemsForUser(user: User): NavItem[] {
  if (user.role === 'admin') {
    const all: NavItem[] = [
      { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, requiredPerm: 'dashboard_access' },
      { path: '/ai-intelligence', label: 'MedTrust AI Intelligence', icon: BrainCircuit, requiredPerm: 'view_inventory' },
      { path: '/hospitals', label: 'Hospital Management', icon: Building2, requiredPerm: 'view_hospitals' },
      { path: '/pharmacists', label: 'Pharmacist Management', icon: UserCheck, requiredPerm: 'manage_pharmacists' },
      { path: '/users', label: 'User Management', icon: Users, requiredPerm: 'manage_team' },
      { path: '/network', label: 'Hospital Network', icon: Network, requiredPerm: 'view_hospitals' },
      { path: '/inventory', label: 'Medicine Inventory', icon: Package, requiredPerm: 'view_inventory' },
      { path: '/requests', label: 'Medicine Requests', icon: ClipboardList, requiredPerm: 'view_requests' },
      { path: '/transfers', label: 'Transfer Tracking', icon: Truck, requiredPerm: 'manage_transfers' },
      { path: '/map', label: 'City Map', icon: MapIcon, requiredPerm: 'view_maps' },
      { path: '/reports', label: 'Reports & Analytics', icon: BarChart3, requiredPerm: 'view_reports' },
      { path: '/notifications', label: 'Notifications', icon: Bell },
      { path: '/team', label: 'Team Management', icon: UserPlus, requiredPerm: 'manage_team' },
      { path: '/activity-logs', label: 'Activity Logs', icon: Activity, requiredPerm: 'view_activity_logs' },
      { path: '/profile', label: 'Profile', icon: UserCircle },
      { path: '/settings', label: 'Settings', icon: Settings },
    ];
    if (user.is_primary_admin) return all;
    return all.filter((item) => !item.requiredPerm || user.permissions.includes(item.requiredPerm));
  }

  if (user.role === 'reviewer') {
    return [
      { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { path: '/applications', label: 'Hospital Applications', icon: FileCheck2 },
      { path: '/verification', label: 'Document Verification', icon: FileSearch },
      { path: '/verified-hospitals', label: 'Verified Hospitals', icon: ShieldCheck },
      { path: '/network', label: 'Hospital Network', icon: Network },
      { path: '/notifications', label: 'Notifications', icon: Bell },
      { path: '/profile', label: 'Profile', icon: UserCircle },
      { path: '/settings', label: 'Settings', icon: Settings },
    ];
  }

  if (user.role === 'hospital') {
    return [
      { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { path: '/ai-intelligence', label: 'MedTrust AI Intelligence', icon: BrainCircuit },
      { path: '/profile', label: 'My Profile', icon: UserCircle },
      { path: '/inventory', label: 'My Inventory', icon: Package },
      { path: '/stock-updates', label: 'Stock Updates', icon: RefreshCw },
      { path: '/availability', label: 'Medicine Availability', icon: Search },
      { path: '/network', label: 'Hospital Network', icon: Network },
      { path: '/requests', label: 'Medicine Requests', icon: ClipboardList },
      { path: '/incoming-requests', label: 'Incoming Requests', icon: ArrowDownLeft },
      { path: '/outgoing-requests', label: 'Outgoing Requests', icon: ArrowUpRight },
      { path: '/transfers', label: 'Transfers', icon: Truck },
      { path: '/transfer-tracking', label: 'Transfer Tracking', icon: Activity },
      { path: '/map', label: 'City Map', icon: MapIcon },
      { path: '/notifications', label: 'Notifications', icon: Bell },
      { path: '/reports', label: 'Reports', icon: BarChart3 },
      { path: '/settings', label: 'Settings', icon: Settings },
    ];
  }

  // Pharmacist
  return [
    { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { path: '/ai-intelligence', label: 'MedTrust AI Intelligence', icon: BrainCircuit },
    { path: '/profile', label: 'My Profile', icon: UserCircle },
    { path: '/inventory', label: 'Medicine Inventory', icon: Package },
    { path: '/add-medicine', label: 'Add Medicine', icon: PlusCircle },
    { path: '/stock-updates', label: 'Stock Updates', icon: RefreshCw },
    { path: '/stock-history', label: 'Stock History', icon: History },
    { path: '/network', label: 'Hospital Network', icon: Network },
    { path: '/incoming-requests', label: 'Incoming Requests', icon: ArrowDownLeft },
    { path: '/outgoing-requests', label: 'Outgoing Requests', icon: ArrowUpRight },
    { path: '/transfers', label: 'Transfers', icon: Truck },
    { path: '/transfer-tracking', label: 'Transfer Tracking', icon: Activity },
    { path: '/notifications', label: 'Notifications', icon: Bell },
    { path: '/reports', label: 'Reports', icon: BarChart3 },
    { path: '/settings', label: 'Settings', icon: Settings },
  ];
}

export function AppShell({
  currentPath,
  onNavigate,
  children,
}: {
  currentPath: string;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}) {
  const { user, logout, notifications, unreadCount, markNotificationRead, markAllNotificationsRead } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const navItems = useMemo(() => (user ? getNavItemsForUser(user) : []), [user]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!user) return null;

  const activeItem = navItems.find((i) => i.path === currentPath);
  const roleLabel =
    user.role === 'admin'
      ? user.is_primary_admin
        ? 'Primary Administrator'
        : 'Administrator'
      : user.role === 'reviewer'
      ? 'Compliance Reviewer'
      : user.role === 'hospital'
      ? 'Hospital Portal'
      : 'Pharmacist Portal';

  const handleNavClick = (path: string) => {
    onNavigate(path);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F7F9FC] flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#1E6B57] focus:text-white focus:text-sm focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex flex-col bg-white border-r border-[#E7EDF2] sticky top-0 h-screen transition-all duration-200 shrink-0 ${
          collapsed ? 'w-[72px]' : 'w-[252px]'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-[#E7EDF2]">
          <button
            type="button"
            onClick={() => handleNavClick(navItems[0]?.path || '/profile')}
            className="flex items-center gap-2.5 overflow-hidden"
          >
            <div className="w-8 h-8 rounded-lg bg-[#EAF7F1] border border-[#A8DCCB] flex items-center justify-center text-[#1E6B57] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            {!collapsed && (
              <span
                className="text-base font-bold tracking-tight text-[#253449] whitespace-nowrap"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                MedTrust
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-lg text-[#718096] hover:text-[#253449] hover:bg-[#F7F9FC] transition-colors"
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        {!collapsed && (
          <div className="px-4 py-3 border-b border-[#E7EDF2] bg-[#F7F9FC]/60">
            <div className="text-xs font-semibold text-[#1E6B57]">{roleLabel}</div>
            {user.hospital_name && (
              <div className="text-xs text-[#718096] truncate mt-0.5">{user.hospital_name}</div>
            )}
          </div>
        )}

        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = currentPath === item.path;
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNavClick(item.path)}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                  active
                    ? 'bg-[#EAF7F1] text-[#1E6B57]'
                    : 'text-[#4A5568] hover:bg-[#F7F9FC] hover:text-[#253449]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#1E6B57]' : 'text-[#718096]'}`} />
                {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                {!collapsed && item.path === '/notifications' && unreadCount > 0 && (
                  <span className="text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded-md bg-[#FCE5E5] text-[#991B1B]">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#E7EDF2]">
          <button
            type="button"
            onClick={logout}
            title={collapsed ? 'Sign out' : undefined}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-[#718096] hover:bg-[#FCE5E5]/60 hover:text-[#991B1B] transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-[#253449]/30"
            />
            <motion.aside
              initial={{ x: -270 }}
              animate={{ x: 0 }}
              exit={{ x: -270 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-[268px] bg-white h-full border-r border-[#E7EDF2] flex flex-col"
            >
              <div className="h-16 px-4 flex items-center justify-between border-b border-[#E7EDF2]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#EAF7F1] border border-[#A8DCCB] flex items-center justify-center text-[#1E6B57]">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <span className="text-base font-bold text-[#253449]">MedTrust</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded-lg text-[#718096] hover:bg-[#F7F9FC]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="px-4 py-3 border-b border-[#E7EDF2] bg-[#F7F9FC]/60">
                <div className="text-xs font-semibold text-[#1E6B57]">{roleLabel}</div>
                {user.hospital_name && <div className="text-xs text-[#718096] truncate">{user.hospital_name}</div>}
              </div>
              <nav aria-label="Mobile navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = currentPath === item.path;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => handleNavClick(item.path)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                        active ? 'bg-[#EAF7F1] text-[#1E6B57]' : 'text-[#4A5568] hover:bg-[#F7F9FC]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate flex-1 text-left">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-[#E7EDF2]">
                <button
                  type="button"
                  onClick={logout}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-[#991B1B] hover:bg-[#FCE5E5]/60"
                >
                  <LogOut className="w-4 h-4" />
                  Sign Out
                </button>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-[#E7EDF2] px-4 lg:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg text-[#253449] hover:bg-[#F7F9FC]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#718096] hidden sm:inline truncate">{roleLabel}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#CBD5E1] hidden sm:inline shrink-0" />
              <span className="font-semibold text-[#253449] truncate">
                {activeItem?.label || 'Workspace'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Notifications Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                }}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                aria-haspopup="dialog"
                className="relative p-2 rounded-lg text-[#4A5568] hover:text-[#253449] hover:bg-[#F7F9FC] transition-colors"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#1E6B57] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-xl border border-[#E7EDF2] shadow-lg overflow-hidden z-40"
                  >
                    <div className="px-4 py-3 border-b border-[#E7EDF2] flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#253449]">
                        Notifications ({unreadCount} unread)
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllNotificationsRead}
                          className="text-xs font-medium text-[#1E6B57] hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-[#E7EDF2]">
                      {notifications.slice(0, 6).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (!n.is_read) markNotificationRead(n.id);
                            setNotifOpen(false);
                            if (n.link_route && navItems.some((item) => item.path === n.link_route)) {
                              onNavigate(n.link_route);
                            } else {
                              onNavigate('/notifications');
                            }
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-[#F7F9FC] transition-colors ${
                            !n.is_read ? 'bg-[#EAF7F1]/40' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold text-[#253449]">{n.title}</span>
                            <span className="text-[11px] text-[#718096] whitespace-nowrap">
                              {formatRelativeTime(n.created_at)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#718096] line-clamp-2">{n.description}</p>
                        </button>
                      ))}
                      {notifications.length === 0 && (
                        <div className="px-4 py-8 text-center text-xs text-[#718096]">
                          No notifications yet.
                        </div>
                      )}
                    </div>
                    <div className="px-4 py-2.5 border-t border-[#E7EDF2] bg-[#F7F9FC]/60 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          onNavigate('/notifications');
                        }}
                        className="text-xs font-semibold text-[#1D557A] hover:underline"
                      >
                        Open Notification Center
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotifOpen(false);
                }}
                aria-label="Account menu"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-lg hover:bg-[#F7F9FC] transition-colors"
              >
                <Avatar name={user.full_name} url={user.avatar_url} size="sm" />
                <div className="hidden md:block text-left">
                  <div className="text-xs font-semibold text-[#253449] leading-tight">{user.full_name}</div>
                  <div className="text-[11px] text-[#718096] leading-tight">{user.designation || roleLabel}</div>
                </div>
              </button>

              <AnimatePresence>
                {profileOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.14 }}
                    className="absolute right-0 mt-2 w-56 bg-white rounded-xl border border-[#E7EDF2] shadow-lg py-1.5 z-40"
                  >
                    <div className="px-3.5 py-2 border-b border-[#E7EDF2]">
                      <div className="text-xs font-semibold text-[#253449] truncate">{user.full_name}</div>
                      <div className="text-[11px] text-[#718096] truncate">{user.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onNavigate('/profile');
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#253449] hover:bg-[#F7F9FC]"
                    >
                      My Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        onNavigate('/settings');
                      }}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#253449] hover:bg-[#F7F9FC]"
                    >
                      Account Settings
                    </button>
                    <div className="my-1 border-t border-[#E7EDF2]" />
                    <button
                      type="button"
                      onClick={logout}
                      className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#FCE5E5]/60"
                    >
                      Sign Out
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* Page Container with Smooth Transition */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-5 lg:p-7 max-w-[1440px] w-full mx-auto"
          onClick={() => {
            if (notifOpen) setNotifOpen(false);
            if (profileOpen) setProfileOpen(false);
          }}
        >
          <motion.div
            key={currentPath}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {children}
          </motion.div>
        </main>
      </div>
    </div>
  );
}
