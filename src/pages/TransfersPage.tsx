import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Map as MapIcon, PackageCheck, Search, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDate, formatDateTime } from '../lib/api';
import {
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { Transfer, TransferStatus } from '../types';

const SENDER_NEXT_STEPS: Record<string, TransferStatus[]> = {
  Accepted: ['Preparing', 'Ready for Dispatch', 'Dispatched', 'Cancelled'],
  'Partially Accepted': ['Preparing', 'Ready for Dispatch', 'Dispatched', 'Cancelled'],
  Preparing: ['Ready for Dispatch', 'Dispatched', 'Cancelled'],
  'Ready for Dispatch': ['Dispatched', 'In Transit', 'Cancelled'],
  Dispatched: ['In Transit'],
  'In Transit': [],
};

const TRACK_STAGES = ['Accepted', 'Preparing', 'Ready for Dispatch', 'Dispatched', 'In Transit', 'Delivered'];

export function TransfersPage({
  trackingView = false,
  onNavigate,
}: {
  trackingView?: boolean;
  onNavigate: (path: string) => void;
}) {
  const { user, syncVersion, hasPermission, notify } = useAuth();
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Completed' | 'Cancelled'>('All');

  const [selected, setSelected] = useState<Transfer | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [updating, setUpdating] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const scope = user?.role === 'admin' ? 'all' : 'mine';
      const res = await apiRequest<{ transfers: Transfer[] }>(`/transfers?scope=${scope}`);
      setTransfers(res.transfers);
      if (selected) {
        setSelected(res.transfers.find((t) => t.id === selected.id) || null);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load transfers.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, user?.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transfers.filter((t) => {
      if (statusFilter === 'Active' && ['Delivered', 'Cancelled', 'Rejected'].includes(t.status)) return false;
      if (statusFilter === 'Completed' && t.status !== 'Delivered') return false;
      if (statusFilter === 'Cancelled' && !['Cancelled', 'Rejected'].includes(t.status)) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.request_id.toLowerCase().includes(q) ||
        t.medicine_name.toLowerCase().includes(q) ||
        t.sender_hospital_name.toLowerCase().includes(q) ||
        t.receiver_hospital_name.toLowerCase().includes(q) ||
        t.batch_number.toLowerCase().includes(q)
      );
    });
  }, [transfers, search, statusFilter]);

  const updateStatus = async (transferId: string, nextStatus: TransferStatus) => {
    setUpdating(true);
    try {
      await apiRequest(`/transfers/${transferId}/status`, {
        method: 'PATCH',
        body: { status: nextStatus, note: statusNote.trim() || undefined },
      });
      notify(
        nextStatus === 'Delivered'
          ? `Delivery confirmed for ${transferId}. Sender and receiver inventories updated atomically.`
          : `Transfer ${transferId} updated to ${nextStatus}.`
      );
      setStatusNote('');
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not update transfer status.', 'error');
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={trackingView ? 'Transfer Tracking & Milestones' : 'Medicine Transfers'}
        subtitle="Coordinate batch preparation, dispatch, and confirmed delivery. Completing delivery atomically updates both hospitals' inventories."
        action={
          (user?.role !== 'admin' || hasPermission('view_maps')) && user?.role !== 'reviewer' ? (
            <button type="button" onClick={() => onNavigate('/map')} className={primaryBtnClass}>
              <MapIcon className="w-4 h-4" />
              View Routes on City Map
            </button>
          ) : undefined
        }
      />

      {/* Filter Bar */}
      <SurfaceCard padding="p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Transfer ID, Request ID, medicine, batch, or hospital..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#F7F9FC] border border-[#E7EDF2] rounded-lg">
            {(['All', 'Active', 'Completed', 'Cancelled'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-white text-[#253449] shadow-xs'
                    : 'text-[#718096] hover:text-[#253449]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </SurfaceCard>

      {loading ? (
        <SurfaceCard>
          <LoadingBlock rows={5} />
        </SurfaceCard>
      ) : filtered.length === 0 ? (
        <SurfaceCard>
          <EmptyState
            title="No Transfers Found"
            description="Accepted medicine requests automatically generate trackable inter-hospital transfers."
          />
        </SurfaceCard>
      ) : (
        <div className="space-y-4">
          {filtered.map((t) => {
            const isSender = (user?.role === 'hospital' || user?.role === 'pharmacist') && user.hospital_id === t.sender_hospital_id;
            const isReceiver = (user?.role === 'hospital' || user?.role === 'pharmacist') && user.hospital_id === t.receiver_hospital_id;
            const isAdminManage = user?.role === 'admin' && hasPermission('manage_transfers');
            const senderOptions = isSender || isAdminManage ? SENDER_NEXT_STEPS[t.status] || [] : [];
            const canConfirmDelivery =
              (isReceiver || isAdminManage) &&
              ['Ready for Dispatch', 'Dispatched', 'In Transit'].includes(t.status) &&
              !t.inventory_settled;

            const stageIndex = TRACK_STAGES.indexOf(t.status);

            return (
              <SurfaceCard key={t.id} className="hover:border-[#C9E5F5] transition-colors">
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs font-semibold text-[#1D557A]">{t.id}</span>
                      <span className="text-xs text-[#94A3B8]">·</span>
                      <span className="font-mono text-xs text-[#718096]">Ref {t.request_id}</span>
                      <StatusTag status={t.status} />
                      {t.inventory_settled && (
                        <span className="text-xs font-medium text-[#166534] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Inventory Settled
                        </span>
                      )}
                    </div>

                    <div className="text-base font-bold text-[#253449]">
                      {t.medicine_name}{' '}
                      <span className="font-mono text-sm font-semibold text-[#1E6B57]">
                        ({t.quantity} {t.medicine_unit})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5568]">
                      <span className="font-semibold text-[#253449]">{t.sender_hospital_name}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-[#1E6B57]" />
                      <span className="font-semibold text-[#253449]">{t.receiver_hospital_name}</span>
                      <span className="text-[#CBD5E1]">|</span>
                      <span className="font-mono">Batch {t.batch_number}</span>
                      <span className="text-[#CBD5E1]">|</span>
                      <span>Exp {formatDate(t.expiry_date)}</span>
                      {t.responsible_pharmacist_name && (
                        <>
                          <span className="text-[#CBD5E1]">|</span>
                          <span>Pharmacist: {t.responsible_pharmacist_name}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Quick Workflow Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {senderOptions
                      .filter((st) => st !== 'Cancelled')
                      .slice(0, 2)
                      .map((nextSt) => (
                        <button
                          key={nextSt}
                          type="button"
                          disabled={updating}
                          onClick={() => updateStatus(t.id, nextSt)}
                          className={softMintBtnClass}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Mark {nextSt}
                        </button>
                      ))}
                    {canConfirmDelivery && (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => updateStatus(t.id, 'Delivered')}
                        className={primaryBtnClass}
                      >
                        <PackageCheck className="w-4 h-4" />
                        Confirm Delivery
                      </button>
                    )}
                    <button type="button" onClick={() => setSelected(t)} className={secondaryBtnClass}>
                      Timeline & Details
                    </button>
                  </div>
                </div>

                {/* Progress Stepper */}
                {!['Cancelled', 'Rejected'].includes(t.status) && (
                  <div className="mt-4 pt-4 border-t border-[#E7EDF2] grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {TRACK_STAGES.map((stage, i) => {
                      const done = stageIndex >= i;
                      return (
                        <div key={stage} className="space-y-1.5">
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done ? 'bg-[#1E6B57]' : 'bg-[#E7EDF2]'
                            }`}
                          />
                          <div
                            className={`text-[11px] font-medium truncate ${
                              done ? 'text-[#253449]' : 'text-[#94A3B8]'
                            }`}
                          >
                            {stage}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </SurfaceCard>
            );
          })}
        </div>
      )}

      {/* Detailed Transfer Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `Transfer ${selected.id}` : ''}
        subtitle={selected ? `${selected.medicine_name} · ${selected.quantity} ${selected.medicine_unit}` : undefined}
        maxWidth="max-w-2xl"
      >
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs">
              <div>
                <span className="text-[#718096] block">Sending Hospital</span>
                <span className="font-semibold text-[#253449]">{selected.sender_hospital_name}</span>
              </div>
              <div>
                <span className="text-[#718096] block">Receiving Hospital</span>
                <span className="font-semibold text-[#253449]">{selected.receiver_hospital_name}</span>
              </div>
              <div>
                <span className="text-[#718096] block">Batch & Manufacturer</span>
                <span className="font-mono text-[#253449]">
                  {selected.batch_number} · {selected.manufacturer}
                </span>
              </div>
              <div>
                <span className="text-[#718096] block">Expiry Date</span>
                <span className="font-mono text-[#253449]">{formatDate(selected.expiry_date)}</span>
              </div>
              <div>
                <span className="text-[#718096] block">Responsible Pharmacist</span>
                <span className="font-medium text-[#253449]">{selected.responsible_pharmacist_name || 'Assigned at hospital'}</span>
              </div>
              <div>
                <span className="text-[#718096] block">Current Status</span>
                <div className="mt-0.5">
                  <StatusTag status={selected.status} />
                </div>
              </div>
            </div>

            {selected.notes && (
              <div className="text-xs text-[#4A5568] p-3.5 rounded-lg bg-[#EDF5FC]/60 border border-[#C9E5F5]">
                <strong className="text-[#253449]">Notes:</strong> {selected.notes}
              </div>
            )}

            {/* Status Update Note + Actions inside Modal */}
            {!['Delivered', 'Cancelled', 'Rejected'].includes(selected.status) && (
              <div className="p-4 rounded-xl border border-[#E7EDF2] space-y-3">
                <label className="block text-xs font-medium text-[#253449]">Add Milestone Note (Optional)</label>
                <input
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="e.g. Cold-pack temperature verified at 4°C, courier departed..."
                  className={inputClass}
                />
                <div className="flex flex-wrap gap-2">
                  {((user?.role === 'hospital' || user?.role === 'pharmacist') && user.hospital_id === selected.sender_hospital_id ||
                    (user?.role === 'admin' && hasPermission('manage_transfers'))) &&
                    (SENDER_NEXT_STEPS[selected.status] || []).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={updating}
                        onClick={() => updateStatus(selected.id, st)}
                        className={st === 'Cancelled' ? 'px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FCE5E5] text-[#991B1B]' : softMintBtnClass}
                      >
                        {st === 'Cancelled' ? 'Cancel Transfer' : `Mark ${st}`}
                      </button>
                    ))}
                  {(((user?.role === 'hospital' || user?.role === 'pharmacist') &&
                    user.hospital_id === selected.receiver_hospital_id) ||
                    (user?.role === 'admin' && hasPermission('manage_transfers'))) &&
                    ['Ready for Dispatch', 'Dispatched', 'In Transit'].includes(selected.status) && (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => updateStatus(selected.id, 'Delivered')}
                        className={primaryBtnClass}
                      >
                        Confirm Delivery & Settle Stock
                      </button>
                    )}
                </div>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-[#253449] mb-2">Transfer Audit Timeline</div>
              <div className="space-y-2.5 border-l-2 border-[#E7EDF2] pl-4 ml-1">
                {selected.timeline.map((step, idx) => (
                  <div key={idx} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#253449]">{step.action}</span>
                      <span className="text-[11px] text-[#718096]">{formatDateTime(step.timestamp)}</span>
                    </div>
                    <div className="text-[#4A5568] mt-0.5">{step.note}</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      {step.actorName} ({step.actorRole})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
