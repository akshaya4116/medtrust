/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell, getNavItemsForUser } from './components/AppShell';
import { SurfaceCard, ToastViewport, primaryBtnClass } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { StockUpdatesPage } from './pages/StockUpdatesPage';
import { RequestsPage } from './pages/RequestsPage';
import { TransfersPage } from './pages/TransfersPage';
import { NetworkPage } from './pages/NetworkPage';
import { CityMapPage } from './pages/CityMapPage';
import { ReviewerPage } from './pages/ReviewerPage';
import { AdminManagePage } from './pages/AdminManagePage';
import { ReportsPage } from './pages/ReportsPage';
import { AiIntelligencePage } from './pages/AiIntelligencePage';
import { NotificationsPage, ProfilePage, SettingsPage } from './pages/NotificationsProfilePage';
import type { RedistributionRecommendation } from './types';

function MedTrustRouter() {
  const { user, toasts, dismissToast } = useAuth();
  const [currentPath, setCurrentPath] = useState<string>(() => window.location.pathname || '/');
  const [prefillRec, setPrefillRec] = useState<RedistributionRecommendation | null>(null);

  useEffect(() => {
    const onPop = () => setCurrentPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setCurrentPath(path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const allowedPaths = useMemo(() => {
    if (!user) return new Set<string>();
    return new Set(getNavItemsForUser(user).map((item) => item.path));
  }, [user]);

  // Default landing path once authenticated
  useEffect(() => {
    if (!user) return;
    if (currentPath === '/' || currentPath === '/login') {
      const defaultPath = getNavItemsForUser(user)[0]?.path || '/profile';
      navigate(defaultPath);
    }
  }, [user, currentPath]);

  const handlePrefillRequest = (rec: RedistributionRecommendation) => {
    setPrefillRec(rec);
    if (user?.role === 'hospital') {
      navigate('/availability');
    } else {
      navigate('/outgoing-requests');
    }
  };

  if (!user) {
    return (
      <>
        <LoginPage />
        <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const isAuthorized = allowedPaths.has(currentPath);

  const renderScreen = () => {
    if (!isAuthorized) {
      const fallbackPath = getNavItemsForUser(user)[0]?.path || '/profile';
      return (
        <SurfaceCard className="max-w-lg mx-auto my-12 text-center py-10 space-y-3">
          <div className="w-12 h-12 rounded-xl bg-[#FCE5E5] text-[#991B1B] flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#253449]">Access Restricted</h2>
          <p className="text-sm text-[#718096]">
            Your role or assigned permissions do not grant access to <span className="font-mono">{currentPath}</span>.
          </p>
          <div className="pt-2">
            <button type="button" onClick={() => navigate(fallbackPath)} className={primaryBtnClass}>
              Return to Authorized Workspace
            </button>
          </div>
        </SurfaceCard>
      );
    }

    switch (currentPath) {
      case '/dashboard':
        return <DashboardPage onNavigate={navigate} onPrefillRequest={handlePrefillRequest} />;
      case '/ai-intelligence':
        return <AiIntelligencePage onNavigate={navigate} />;
      case '/inventory':
        return (
          <InventoryPage
            mode={user.role === 'admin' ? 'admin-all' : 'mine'}
            onNavigate={navigate}
          />
        );
      case '/availability':
        return (
          <InventoryPage
            mode="availability"
            onNavigate={navigate}
            prefillRec={prefillRec}
            onClearPrefill={() => setPrefillRec(null)}
          />
        );
      case '/add-medicine':
        return <InventoryPage mode="add" onNavigate={navigate} />;
      case '/stock-updates':
        return <StockUpdatesPage />;
      case '/stock-history':
        return <StockUpdatesPage historyOnly />;
      case '/requests':
        return <RequestsPage scope="all" onNavigate={navigate} />;
      case '/incoming-requests':
        return <RequestsPage scope="incoming" onNavigate={navigate} />;
      case '/outgoing-requests':
        return <RequestsPage scope="outgoing" onNavigate={navigate} />;
      case '/transfers':
        return <TransfersPage onNavigate={navigate} />;
      case '/transfer-tracking':
        return <TransfersPage trackingView onNavigate={navigate} />;
      case '/network':
        return <NetworkPage onNavigate={navigate} />;
      case '/map':
        return <CityMapPage onNavigate={navigate} />;
      case '/applications':
        return <ReviewerPage mode="applications" />;
      case '/verification':
        return <ReviewerPage mode="verification" />;
      case '/verified-hospitals':
        return <ReviewerPage mode="verified" />;
      case '/hospitals':
        return <AdminManagePage section="hospitals" />;
      case '/pharmacists':
        return <AdminManagePage section="pharmacists" />;
      case '/users':
        return <AdminManagePage section="users" />;
      case '/team':
        return <AdminManagePage section="team" />;
      case '/activity-logs':
        return <AdminManagePage section="activity-logs" />;
      case '/reports':
        return <ReportsPage />;
      case '/notifications':
        return <NotificationsPage onNavigate={navigate} />;
      case '/profile':
        return <ProfilePage />;
      case '/settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onNavigate={navigate} onPrefillRequest={handlePrefillRequest} />;
    }
  };

  return (
    <>
      <AppShell currentPath={currentPath} onNavigate={navigate}>
        {renderScreen()}
      </AppShell>
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MedTrustRouter />
    </AuthProvider>
  );
}
