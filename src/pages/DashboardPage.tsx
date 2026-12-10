import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Clock,
  Megaphone,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime, formatRelativeTime } from '../lib/api';
import {
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  StatCard,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { RedistributionRecommendation } from '../types';

export function DashboardPage({
  onNavigate,
  onPrefillRequest,
}: {
  onNavigate: (path: string) => void;
  onPrefillRequest?: (rec: RedistributionRecommendation) => void;
}) {
  const { user, syncVersion, hasPermission, notify } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Admin announcement modal
  const [annOpen, setAnnOpen] = useState(false);
  const [annForm, setAnnForm] = useState({ title: '', message: '', severity: 'Advisory' });
  const [annSaving, setAnnSaving] = useState(false);

  const load = async () => {
    try {
      const res = await apiRequest('/dashboard');
      setData(res);
      setError('');
    } catch (err: any) {
      setError(err.message || 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, user?.id]);

  const publishAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnnSaving(true);
    try {
      await apiRequest('/announcements', { method: 'POST', body: annForm });
      notify('Network announcement published.');
      setAnnOpen(false);
      setAnnForm({ title: '', message: '', severity: 'Advisory' });
      load();
    } catch (err: any) {
      notify(err.message || 'Failed to publish announcement.', 'error');
    } finally {
      setAnnSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Dashboard" subtitle="Loading network telemetry and stock insights..." />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white rounded-xl border border-[#E7EDF2] animate-pulse" />
          ))}
        </div>
        <LoadingBlock rows={5} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <SurfaceCard>
        <EmptyState
          title="Dashboard Unavailable"
          description={error || 'Unable to fetch dashboard data.'}
          action={
            <button type="button" onClick={load} className={primaryBtnClass}>
              Retry
            </button>
          }
        />
      </SurfaceCard>
    );
  }

  // --- ADMINISTRATOR DASHBOARD ---
  if (data.role === 'admin') {
    const s = data.stats;
    return (
      <div className="space-y-6">
        <PageHeader
          title="Administrator Overview"
          subtitle="Centralized visibility across registered Hyderabad hospitals, inventory health, requests, and active transfers."
          action={
            <div className="flex items-center gap-2">
              {hasPermission('manage_announcements') && (
                <button type="button" onClick={() => setAnnOpen(true)} className={secondaryBtnClass}>
                  <Megaphone className="w-4 h-4 text-[#1E6B57]" />
                  New Announcement
                </button>
              )}
              {hasPermission('view_maps') && (
                <button type="button" onClick={() => onNavigate('/map')} className={primaryBtnClass}>
                  Open City Map
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          }
        />

        {data.announcements?.length > 0 && (
          <div className="bg-[#EDF5FC] border border-[#C9E5F5] rounded-xl px-4 py-3 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Megaphone className="w-4 h-4 text-[#1D557A] mt-0.5 shrink-0" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#253449]">{data.announcements[0].title}</span>
                  <StatusTag status={data.announcements[0].severity} />
                </div>
                <p className="text-xs text-[#4A5568] mt-0.5">{data.announcements[0].message}</p>
              </div>
            </div>
            <span className="text-[11px] text-[#718096] whitespace-nowrap">
              {formatRelativeTime(data.announcements[0].created_at)}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatCard
            label="Registered Hospitals"
            value={s.totalHospitals}
            hint={`${s.verifiedHospitals} verified in network`}
            tone="blue"
            onClick={() => hasPermission('view_hospitals') && onNavigate('/hospitals')}
          />
          <StatCard
            label="Pending Applications"
            value={s.pendingApplications}
            hint="Awaiting compliance review"
            tone={s.pendingApplications > 0 ? 'warning' : 'mint'}
            onClick={() => hasPermission('view_hospitals') && onNavigate('/hospitals')}
          />
          <StatCard
            label="Total Pharmacists"
            value={s.totalPharmacists}
            hint="Linked to verified facilities"
            onClick={() => hasPermission('manage_pharmacists') && onNavigate('/pharmacists')}
          />
          <StatCard
            label="Tracked Medicines"
            value={s.totalMedicines}
            hint="Essential formulary items"
            onClick={() => hasPermission('view_inventory') && onNavigate('/inventory')}
          />
          <StatCard
            label="Verified Hospitals"
            value={s.verifiedHospitals}
            hint="Active in medicine exchange"
            tone="mint"
          />
          <StatCard
            label="Active Requests"
            value={s.activeRequests}
            hint="Pending & approved exchanges"
            tone="blue"
            onClick={() => hasPermission('view_requests') && onNavigate('/requests')}
          />
          <StatCard
            label="Ongoing Transfers"
            value={s.ongoingTransfers}
            hint="Preparing, dispatched & in transit"
            tone="blue"
            onClick={() => hasPermission('manage_transfers') && onNavigate('/transfers')}
          />
          <StatCard
            label="Critical Stock Alerts"
            value={s.criticalAlerts}
            hint="Immediate attention recommended"
            tone={s.criticalAlerts > 0 ? 'critical' : 'mint'}
            onClick={() => hasPermission('view_inventory') && onNavigate('/inventory')}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Recently Registered Hospitals */}
          <SurfaceCard className="lg:col-span-7">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#253449]">Recently Registered Hospitals</h2>
                <p className="text-xs text-[#718096]">Latest onboarding applications and verification state</p>
              </div>
              {hasPermission('view_hospitals') && (
                <button
                  type="button"
                  onClick={() => onNavigate('/hospitals')}
                  className="text-xs font-semibold text-[#1E6B57] hover:underline"
                >
                  View all
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E7EDF2] text-[11px] font-medium text-[#718096]">
                    <th className="pb-2.5 pr-3">Hospital</th>
                    <th className="pb-2.5 pr-3">Registration</th>
                    <th className="pb-2.5 pr-3 text-right">Beds</th>
                    <th className="pb-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EDF2] text-sm">
                  {data.recentHospitals.map((h: any) => (
                    <tr key={h.id} className="hover:bg-[#F7F9FC] transition-colors">
                      <td className="py-3 pr-3">
                        <div className="font-medium text-[#253449]">{h.name}</div>
                        <div className="text-xs text-[#718096]">
                          {h.city}, {h.state}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-xs text-[#4A5568]">{h.registration_number}</td>
                      <td className="py-3 pr-3 text-right font-mono tabular-nums text-xs text-[#253449]">{h.beds}</td>
                      <td className="py-3 text-right">
                        <StatusTag status={h.verification_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SurfaceCard>

          {/* Recent Platform Activities */}
          <SurfaceCard className="lg:col-span-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#253449]">Recent Platform Activities</h2>
                <p className="text-xs text-[#718096]">Live audit feed across roles</p>
              </div>
              {hasPermission('view_activity_logs') && (
                <button
                  type="button"
                  onClick={() => onNavigate('/activity-logs')}
                  className="text-xs font-semibold text-[#1E6B57] hover:underline"
                >
                  Full logs
                </button>
              )}
            </div>
            <div className="space-y-3">
              {data.recentActivities.slice(0, 6).map((act: any) => (
                <div key={act.id} className="pb-3 border-b border-[#E7EDF2] last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#253449]">{act.action}</span>
                    <span className="text-[11px] text-[#718096] whitespace-nowrap">
                      {formatRelativeTime(act.created_at)}
                    </span>
                  </div>
                  <p className="text-xs text-[#718096] mt-0.5 line-clamp-2">{act.details}</p>
                  <div className="text-[11px] text-[#94A3B8] mt-1">
                    {act.actor_name} · {act.actor_role}
                  </div>
                </div>
              ))}
            </div>
          </SurfaceCard>
        </div>

        {/* Network Stockout Prevention Recommendations */}
        <RecommendationsSection
          recommendations={data.recommendations || []}
          readOnly
          onNavigate={onNavigate}
        />

        <Modal
          open={annOpen}
          onClose={() => setAnnOpen(false)}
          title="Publish Network Announcement"
          subtitle="Visible on dashboards across verified hospitals and pharmacy teams."
        >
          <form onSubmit={publishAnnouncement} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Title *</label>
              <input
                required
                value={annForm.title}
                onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                placeholder="e.g. Regional Critical-Care Buffer Advisory"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Severity</label>
              <select
                value={annForm.severity}
                onChange={(e) => setAnnForm({ ...annForm, severity: e.target.value })}
                className={inputClass}
              >
                <option value="Info">Info</option>
                <option value="Advisory">Advisory</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Message *</label>
              <textarea
                required
                rows={3}
                value={annForm.message}
                onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
                placeholder="Write guidance for hospitals and pharmacists..."
                className={inputClass}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAnnOpen(false)} className={secondaryBtnClass}>
                Cancel
              </button>
              <button type="submit" disabled={annSaving} className={primaryBtnClass}>
                {annSaving ? 'Publishing...' : 'Publish Announcement'}
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // --- REVIEWER DASHBOARD ---
  if (data.role === 'reviewer') {
    const s = data.stats;
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reviewer Compliance Dashboard"
          subtitle="Manual review and verification of hospital registration certificates, HFR details, and supporting documents."
          action={
            <button type="button" onClick={() => onNavigate('/applications')} className={primaryBtnClass}>
              Open Applications Queue
              <ArrowRight className="w-4 h-4" />
            </button>
          }
        />

        <div className="bg-[#EDF5FC] border border-[#C9E5F5] rounded-xl px-4 py-3 text-xs text-[#1D557A] flex items-center gap-2.5">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            <strong>Manual Review Policy:</strong> Verification decisions are based on manual inspection of uploaded documents. This prototype does not perform automated external government registry lookups.
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <StatCard label="Total Applications" value={s.totalApplications} onClick={() => onNavigate('/applications')} />
          <StatCard
            label="Pending"
            value={s.pendingApplications}
            tone={s.pendingApplications > 0 ? 'warning' : 'mint'}
            onClick={() => onNavigate('/applications')}
          />
          <StatCard label="Under Review" value={s.underReviewApplications} tone="blue" onClick={() => onNavigate('/verification')} />
          <StatCard label="Approved" value={s.approvedHospitals} tone="mint" onClick={() => onNavigate('/verified-hospitals')} />
          <StatCard label="Rejected" value={s.rejectedApplications} tone="critical" />
          <StatCard
            label="Docs Requested"
            value={s.additionalDocsRequired}
            tone={s.additionalDocsRequired > 0 ? 'warning' : 'neutral'}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <SurfaceCard className="lg:col-span-7">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#253449]">Applications Awaiting Action</h2>
                <p className="text-xs text-[#718096]">Inspect certificates, flag mismatches, or request additional documents</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/applications')}
                className="text-xs font-semibold text-[#1E6B57] hover:underline"
              >
                Review all
              </button>
            </div>
            {data.priorityApplications.length === 0 ? (
              <EmptyState title="Queue Clear" description="All submitted hospital applications have been processed." />
            ) : (
              <div className="divide-y divide-[#E7EDF2]">
                {data.priorityApplications.map((h: any) => (
                  <div key={h.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm text-[#253449]">{h.name}</div>
                      <div className="text-xs text-[#718096] mt-0.5">
                        Reg: <span className="font-mono">{h.registration_number}</span> · {h.city} · {h.beds} beds
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <StatusTag status={h.verification_status} />
                      <button
                        type="button"
                        onClick={() => onNavigate('/applications')}
                        className={softMintBtnClass}
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard className="lg:col-span-5">
            <h2 className="text-base font-semibold text-[#253449] mb-1">Recent Review Activity</h2>
            <p className="text-xs text-[#718096] mb-4">Audit trail with timestamps and reviewer attribution</p>
            <div className="space-y-3.5">
              {data.recentReviews.map((r: any) => (
                <div key={r.id} className="pb-3 border-b border-[#E7EDF2] last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#253449]">{r.hospital_name}</span>
                    <StatusTag status={r.action} />
                  </div>
                  <p className="text-xs text-[#718096] mt-1">{r.comments}</p>
                  <div className="text-[11px] text-[#94A3B8] mt-1">
                    {r.reviewer_name} · {formatDateTime(r.created_at)}
                  </div>
                </div>
              ))}
            </div>
          </SurfaceCard>
        </div>
      </div>
    );
  }

  // --- HOSPITAL & PHARMACIST DASHBOARDS ---
  const isPharmacist = data.role === 'pharmacist';
  const s = data.stats;

  return (
    <div className="space-y-6">
      <PageHeader
        title={isPharmacist ? 'Pharmacist Operations Dashboard' : `${data.hospital?.name || 'Hospital'} Dashboard`}
        subtitle={
          isPharmacist
            ? `Managing pharmacy stock, batch expiry, and transfer dispatch for ${data.hospital?.name || 'your hospital'}.`
            : 'Monitor essential medicine stock levels, prevent stockouts, and coordinate verified inter-hospital transfers.'
        }
        action={
          <div className="flex items-center gap-2">
            {isPharmacist ? (
              <>
                <button type="button" onClick={() => onNavigate('/add-medicine')} className={secondaryBtnClass}>
                  <Plus className="w-4 h-4 text-[#1E6B57]" />
                  Add Medicine
                </button>
                <button type="button" onClick={() => onNavigate('/stock-updates')} className={primaryBtnClass}>
                  <RefreshCw className="w-4 h-4" />
                  Record Stock Update
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => onNavigate('/stock-updates')} className={secondaryBtnClass}>
                  <RefreshCw className="w-4 h-4 text-[#1E6B57]" />
                  Stock Updates
                </button>
                <button type="button" onClick={() => onNavigate('/availability')} className={primaryBtnClass}>
                  Request Medicine
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        }
      />

      {data.announcements?.length > 0 && (
        <div className="bg-[#EDF5FC] border border-[#C9E5F5] rounded-xl px-4 py-3 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Megaphone className="w-4 h-4 text-[#1D557A] mt-0.5 shrink-0" />
            <div>
              <span className="text-xs font-semibold text-[#253449]">{data.announcements[0].title}</span>
              <p className="text-xs text-[#4A5568] mt-0.5">{data.announcements[0].message}</p>
            </div>
          </div>
          <span className="text-[11px] text-[#718096] whitespace-nowrap">
            {formatRelativeTime(data.announcements[0].created_at)}
          </span>
        </div>
      )}

      {/* Role-Specific Metric Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        <StatCard
          label={isPharmacist ? 'Medicines Managed' : 'Total Medicines'}
          value={s.totalMedicines}
          hint={`${s.totalAvailableStock.toLocaleString()} total units`}
          onClick={() => onNavigate('/inventory')}
        />
        <StatCard
          label="Critical & Low Stock"
          value={s.criticalStockCount + s.lowStockCount}
          hint={`${s.criticalStockCount} critical · ${s.lowStockCount} low`}
          tone={s.criticalStockCount > 0 ? 'critical' : s.lowStockCount > 0 ? 'warning' : 'mint'}
          onClick={() => onNavigate('/stock-updates')}
        />
        <StatCard
          label="Near-Expiry Batches"
          value={s.nearExpiryCount}
          hint="Expiring within 45 days or expired"
          tone={s.nearExpiryCount > 0 ? 'warning' : 'mint'}
          onClick={() => onNavigate('/stock-updates')}
        />
        <StatCard
          label="Surplus Medicines"
          value={s.surplusCount}
          hint="Safe to share with network"
          tone="mint"
          onClick={() => onNavigate('/inventory')}
        />
        <StatCard
          label={isPharmacist ? 'Incoming / Outgoing' : 'Active Requests & Transfers'}
          value={`${s.incomingRequestsCount} / ${s.ongoingTransfersCount}`}
          hint={`${s.incomingRequestsCount} incoming req · ${s.ongoingTransfersCount} transfers`}
          tone="blue"
          onClick={() => onNavigate('/incoming-requests')}
        />
      </div>

      {/* Stockout Prevention & Redistribution Insights */}
      <RecommendationsSection
        recommendations={data.recommendations || []}
        onNavigate={onNavigate}
        onPrefillRequest={onPrefillRequest}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Low & Critical Stock Alerts */}
        <SurfaceCard className="lg:col-span-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-[#991B1B]" />
              <h2 className="text-base font-semibold text-[#253449]">Low & Critical Stock Watchlist</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/inventory')}
              className="text-xs font-semibold text-[#1E6B57] hover:underline"
            >
              View inventory
            </button>
          </div>
          {data.lowAndCriticalItems.length === 0 ? (
            <EmptyState
              title="All Reserves Healthy"
              description="No medicines are currently below minimum required thresholds."
            />
          ) : (
            <div className="divide-y divide-[#E7EDF2]">
              {data.lowAndCriticalItems.map((item: any) => (
                <div key={item.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#253449] truncate">{item.medicine_name}</div>
                    <div className="text-xs text-[#718096] font-mono tabular-nums mt-0.5">
                      {item.available_quantity} / {item.minimum_required} {item.unit} · Est. {item.days_until_stockout}d cover
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusTag status={item.stock_status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>

        {/* Active Transfers & Incoming Requests */}
        <SurfaceCard className="lg:col-span-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#1D557A]" />
              <h2 className="text-base font-semibold text-[#253449]">Ongoing Transfers & Incoming Requests</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/transfers')}
              className="text-xs font-semibold text-[#1E6B57] hover:underline"
            >
              Manage transfers
            </button>
          </div>
          {data.activeTransfers.length === 0 && data.recentIncomingRequests.length === 0 ? (
            <EmptyState
              title="No Active Exchanges"
              description="Incoming requests and active inter-hospital transfers will appear here."
            />
          ) : (
            <div className="divide-y divide-[#E7EDF2]">
              {data.activeTransfers.map((t: any) => (
                <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#253449] truncate">
                      {t.medicine_name} ({t.quantity} {t.medicine_unit})
                    </div>
                    <div className="text-xs text-[#718096] truncate mt-0.5">
                      {t.sender_hospital_name} → {t.receiver_hospital_name}
                    </div>
                  </div>
                  <StatusTag status={t.status} />
                </div>
              ))}
              {data.recentIncomingRequests
                .filter((r: any) => ['Pending', 'Under Review'].includes(r.status))
                .slice(0, 3)
                .map((r: any) => (
                  <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#253449] truncate">
                        Incoming Request: {r.medicine_name} ({r.requested_quantity} {r.medicine_unit})
                      </div>
                      <div className="text-xs text-[#718096] truncate mt-0.5">
                        From {r.requester_hospital_name} · {r.urgency} urgency
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('/incoming-requests')}
                      className={softMintBtnClass}
                    >
                      Respond
                    </button>
                  </div>
                ))}
            </div>
          )}
        </SurfaceCard>
      </div>

      {/* Recent Inventory Updates */}
      <SurfaceCard>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#1E6B57]" />
            <h2 className="text-base font-semibold text-[#253449]">Recent Stock Updates</h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(isPharmacist ? '/stock-history' : '/stock-updates')}
            className="text-xs font-semibold text-[#1E6B57] hover:underline"
          >
            View full history
          </button>
        </div>
        {data.recentStockUpdates.length === 0 ? (
          <EmptyState title="No Recent Updates" description="Stock additions, reductions, and transfer adjustments will log here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7EDF2] text-[11px] font-medium text-[#718096]">
                  <th className="pb-2.5 pr-3">Transaction</th>
                  <th className="pb-2.5 pr-3">Medicine & Batch</th>
                  <th className="pb-2.5 pr-3">Type</th>
                  <th className="pb-2.5 pr-3 text-right">Change</th>
                  <th className="pb-2.5 pr-3">Updated By</th>
                  <th className="pb-2.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EDF2] text-sm">
                {data.recentStockUpdates.slice(0, 5).map((tx: any) => (
                  <tr key={tx.id} className="hover:bg-[#F7F9FC]">
                    <td className="py-2.5 pr-3 font-mono text-xs text-[#718096]">{tx.id}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[#253449]">{tx.medicine_name}</div>
                      <div className="text-xs font-mono text-[#718096]">{tx.batch_number}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-[#4A5568]">{tx.update_type}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-xs font-semibold">
                      <span className={tx.quantity_difference >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'}>
                        {tx.quantity_difference >= 0 ? `+${tx.quantity_difference}` : tx.quantity_difference}
                      </span>
                      <span className="text-[#718096] font-normal ml-1.5">({tx.updated_quantity})</span>
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-[#4A5568]">{tx.updated_by_name}</td>
                    <td className="py-2.5 text-right text-xs text-[#718096] whitespace-nowrap">
                      {formatRelativeTime(tx.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}

function RecommendationsSection({
  recommendations,
  readOnly = false,
  onNavigate,
  onPrefillRequest,
}: {
  recommendations: RedistributionRecommendation[];
  readOnly?: boolean;
  onNavigate: (path: string) => void;
  onPrefillRequest?: (rec: RedistributionRecommendation) => void;
}) {
  return (
    <SurfaceCard>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#92400E]" />
            <h2 className="text-base font-semibold text-[#253449]">
              Stockout Prevention & Redistribution Recommendations
            </h2>
          </div>
          <p className="text-xs text-[#718096] mt-0.5">
            Prototype estimates based on simulated daily consumption, lead times, expiry dates, and hospital distance. All transfers require explicit user authorization.
          </p>
        </div>
      </div>

      {recommendations.length === 0 ? (
        <EmptyState
          title="No Immediate Redistribution Needed"
          description="No verified hospital shortages currently match nearby surplus stock."
        />
      ) : (
        <div className="divide-y divide-[#E7EDF2]">
          {recommendations.map((rec, idx) => (
            <div
              key={`${rec.shortage_hospital_id}-${rec.medicine_id}-${idx}`}
              className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#253449]">{rec.medicine_name}</span>
                  <StatusTag status={rec.risk_level} />
                  <span className="text-xs font-mono tabular-nums text-[#718096]">
                    ~{rec.days_until_stockout} days until stockout
                  </span>
                </div>
                <div className="text-xs text-[#4A5568]">
                  <Building2 className="w-3.5 h-3.5 inline mr-1 text-[#718096]" />
                  <strong>{rec.shortage_hospital_name}</strong> ({rec.shortage_current_qty} {rec.unit}) ← Recommended{' '}
                  <strong className="text-[#1E6B57]">
                    {rec.recommended_transfer_qty} {rec.unit}
                  </strong>{' '}
                  from <strong>{rec.supplier_hospital_name}</strong> (Surplus: {rec.supplier_surplus_qty}, {rec.distance_km} km)
                </div>
                <div className="text-xs text-[#718096]">{rec.rationale}</div>
              </div>

              {!readOnly && (
                <div className="shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (onPrefillRequest) {
                        onPrefillRequest(rec);
                      } else {
                        onNavigate('/availability');
                      }
                    }}
                    className={softMintBtnClass}
                  >
                    Authorize Request
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </SurfaceCard>
  );
}
