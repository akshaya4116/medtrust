import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Eye,
  Phone,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';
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
import type { Hospital, Medicine, MedicineRequest } from '../types';

export function RequestsPage({
  scope,
  onNavigate,
}: {
  scope: 'all' | 'incoming' | 'outgoing';
  onNavigate: (path: string) => void;
}) {
  const { user, syncVersion, notify } = useAuth();
  const [requests, setRequests] = useState<MedicineRequest[]>([]);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Detail & Action Modal
  const [selectedReq, setSelectedReq] = useState<MedicineRequest | null>(null);
  const [actionType, setActionType] = useState<'Accept' | 'Partially Accept' | 'Reject' | 'Suggest Quantity' | 'Mark Under Review' | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [actionQty, setActionQty] = useState('');
  const [processing, setProcessing] = useState(false);

  // Create New Request Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    supplier_hospital_id: '',
    medicine_id: '',
    requested_quantity: '40',
    urgency: 'High',
    reason: '',
  });
  const [creating, setCreating] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [reqRes, hospRes, medRes] = await Promise.all([
        apiRequest<{ requests: MedicineRequest[] }>(`/requests?scope=${scope}`),
        apiRequest<{ hospitals: Hospital[] }>('/hospitals?verified=true'),
        apiRequest<{ medicines: Medicine[] }>('/medicines'),
      ]);
      setRequests(reqRes.requests);
      setHospitals(hospRes.hospitals.filter((h) => h.id !== user?.hospital_id));
      setMedicines(medRes.medicines);
      if (selectedReq) {
        const fresh = reqRes.requests.find((r) => r.id === selectedReq.id) || null;
        setSelectedReq(fresh);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load medicine requests.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, scope]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.id.toLowerCase().includes(q) ||
        r.medicine_name.toLowerCase().includes(q) ||
        r.requester_hospital_name.toLowerCase().includes(q) ||
        r.supplier_hospital_name.toLowerCase().includes(q)
      );
    });
  }, [requests, search, statusFilter]);

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiRequest<{ id: string }>('/requests', {
        method: 'POST',
        body: {
          ...createForm,
          requested_quantity: Number(createForm.requested_quantity),
        },
      });
      notify(`Medicine request ${res.id} submitted and synced to supplying hospital.`);
      setCreateOpen(false);
      setCreateForm({
        supplier_hospital_id: '',
        medicine_id: '',
        requested_quantity: '40',
        urgency: 'High',
        reason: '',
      });
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not create request.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleProcessAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq || !actionType) return;
    setProcessing(true);
    try {
      const res = await apiRequest<{ status: string; transferId: string | null }>(
        `/requests/${selectedReq.id}/action`,
        {
          method: 'POST',
          body: {
            action: actionType,
            note: actionNote,
            approved_quantity: actionType === 'Partially Accept' ? Number(actionQty) : undefined,
            suggested_quantity: actionType === 'Suggest Quantity' ? Number(actionQty) : undefined,
          },
        }
      );
      notify(
        res.transferId
          ? `Request ${res.status}. Transfer ${res.transferId} created automatically.`
          : `Request updated to ${res.status}.`
      );
      setActionType(null);
      setActionNote('');
      setActionQty('');
      await load();
    } catch (err: any) {
      notify(err.message || 'Failed to update request.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const handleCancelRequest = async (req: MedicineRequest) => {
    setProcessing(true);
    try {
      await apiRequest(`/requests/${req.id}/action`, {
        method: 'POST',
        body: { action: 'Cancel', note: 'Cancelled by requesting hospital.' },
      });
      notify(`Request ${req.id} cancelled.`);
      setSelectedReq(null);
      await load();
    } catch (err: any) {
      notify(err.message || 'Failed to cancel request.', 'error');
    } finally {
      setProcessing(false);
    }
  };

  const title =
    scope === 'incoming'
      ? 'Incoming Medicine Requests'
      : scope === 'outgoing'
      ? 'Outgoing Medicine Requests'
      : 'Medicine Requests Overview';

  const canCreate = user?.role === 'hospital' || user?.role === 'pharmacist';

  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        subtitle="Synchronized canonical requests between verified hospitals. All responses update both facilities and generate notifications immediately."
        action={
          canCreate && (
            <button type="button" onClick={() => setCreateOpen(true)} className={primaryBtnClass}>
              <Plus className="w-4 h-4" />
              New Medicine Request
            </button>
          )
        }
      />

      <SurfaceCard padding="p-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by Request ID, medicine, requesting or supplying hospital..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`${inputClass} sm:w-48`}
          >
            <option value="All">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Under Review">Under Review</option>
            <option value="Accepted">Accepted</option>
            <option value="Partially Accepted">Partially Accepted</option>
            <option value="Rejected">Rejected</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>
      </SurfaceCard>

      <SurfaceCard padding="p-0">
        {loading ? (
          <div className="p-6">
            <LoadingBlock rows={5} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No Medicine Requests"
              description="Submitted and incoming hospital requests appear here in real time."
              action={
                canCreate ? (
                  <button type="button" onClick={() => setCreateOpen(true)} className={primaryBtnClass}>
                    Create Request
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[11px] font-medium text-[#718096]">
                  <th className="py-3 pl-5 pr-3">Request ID</th>
                  <th className="py-3 px-3">Medicine</th>
                  <th className="py-3 px-3">Requesting → Supplying</th>
                  <th className="py-3 px-3 text-right">Qty</th>
                  <th className="py-3 px-3">Urgency</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Updated</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EDF2] text-sm">
                {filtered.map((r) => {
                  const isSupplierForRow =
                    (user?.role === 'hospital' || user?.role === 'pharmacist') &&
                    user.hospital_id === r.supplier_hospital_id;
                  const canRespond = isSupplierForRow && ['Pending', 'Under Review'].includes(r.status);

                  return (
                    <tr key={r.id} className="hover:bg-[#F7F9FC]/80 transition-colors">
                      <td className="py-3.5 pl-5 pr-3 font-mono text-xs text-[#253449]">
                        <div>{r.id}</div>
                        {r.transfer_id && (
                          <button
                            type="button"
                            onClick={() => onNavigate('/transfers')}
                            className="text-[11px] text-[#1D557A] hover:underline mt-0.5 block"
                          >
                            {r.transfer_id}
                          </button>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="font-semibold text-[#253449]">{r.medicine_name}</div>
                        <div className="text-xs text-[#718096]">{r.medicine_category}</div>
                      </td>
                      <td className="py-3.5 px-3 text-xs">
                        <div className="font-medium text-[#253449]">{r.requester_hospital_name}</div>
                        <div className="text-[#718096]">from {r.supplier_hospital_name}</div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs">
                        <div className="font-semibold text-[#253449]">
                          {r.requested_quantity} {r.medicine_unit}
                        </div>
                        {r.approved_quantity != null && (
                          <div className="text-[#166534]">Approved: {r.approved_quantity}</div>
                        )}
                        {r.suggested_quantity != null && r.approved_quantity == null && (
                          <div className="text-[#92400E]">Suggested: {r.suggested_quantity}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <StatusTag status={r.urgency} />
                      </td>
                      <td className="py-3.5 px-3">
                        <StatusTag status={r.status} />
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#718096] whitespace-nowrap">
                        {formatDateTime(r.updated_at)}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canRespond && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedReq(r);
                                setActionType('Accept');
                                setActionNote('');
                                setActionQty(String(Math.max(1, Math.floor(r.requested_quantity / 2))));
                              }}
                              className={softMintBtnClass}
                            >
                              Respond
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedReq(r);
                              setActionType(null);
                            }}
                            className={secondaryBtnClass}
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>

      {/* Request Details & Supplier Action Modal */}
      <Modal
        open={Boolean(selectedReq)}
        onClose={() => {
          setSelectedReq(null);
          setActionType(null);
        }}
        title={selectedReq ? `Medicine Request ${selectedReq.id}` : ''}
        subtitle={
          selectedReq
            ? `${selectedReq.medicine_name} · ${selectedReq.requested_quantity} ${selectedReq.medicine_unit}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {selectedReq && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs">
              <div>
                <div className="text-[#718096]">Requesting Hospital</div>
                <div className="font-semibold text-[#253449] mt-0.5">{selectedReq.requester_hospital_name}</div>
                {selectedReq.requester_phone && (
                  <div className="text-[#1D557A] mt-0.5 flex items-center gap-1">
                    <Phone className="w-3 h-3" /> {selectedReq.requester_contact} · {selectedReq.requester_phone}
                  </div>
                )}
              </div>
              <div>
                <div className="text-[#718096]">Supplying Hospital</div>
                <div className="font-semibold text-[#253449] mt-0.5">{selectedReq.supplier_hospital_name}</div>
                {selectedReq.supplier_phone && (
                  <div className="text-[#1D557A] mt-0.5 flex items-center gap-1">
                    <Phone className="w-3 h-3" /> {selectedReq.supplier_contact} · {selectedReq.supplier_phone}
                  </div>
                )}
              </div>
              <div>
                <div className="text-[#718096]">Status & Urgency</div>
                <div className="flex items-center gap-2 mt-1">
                  <StatusTag status={selectedReq.status} />
                  <StatusTag status={selectedReq.urgency} />
                </div>
              </div>
              <div>
                <div className="text-[#718096]">Requested By</div>
                <div className="font-medium text-[#253449] mt-0.5">{selectedReq.created_by_name}</div>
                <div className="text-[#718096]">{formatDateTime(selectedReq.created_at)}</div>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#253449] mb-1">Clinical Reason</div>
              <p className="text-sm text-[#4A5568] bg-white p-3 rounded-lg border border-[#E7EDF2]">
                {selectedReq.reason}
              </p>
            </div>

            {selectedReq.supplier_note && (
              <div>
                <div className="text-xs font-semibold text-[#253449] mb-1">Supplying Hospital Note</div>
                <p className="text-sm text-[#4A5568] bg-[#EDF5FC]/60 p-3 rounded-lg border border-[#C9E5F5]">
                  {selectedReq.supplier_note}
                </p>
              </div>
            )}

            {/* Supplier Response Controls */}
            {((user?.role === 'hospital' || user?.role === 'pharmacist') &&
              user.hospital_id === selectedReq.supplier_hospital_id &&
              ['Pending', 'Under Review'].includes(selectedReq.status)) && (
              <div className="p-4 rounded-xl border border-[#A8DCCB] bg-[#EAF7F1]/40 space-y-4">
                <div className="text-xs font-semibold text-[#1E6B57]">Respond to Incoming Request</div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { key: 'Accept', label: 'Accept Full', icon: Check },
                      { key: 'Partially Accept', label: 'Accept Partially', icon: SlidersHorizontal },
                      { key: 'Suggest Quantity', label: 'Suggest Quantity', icon: Clock },
                      { key: 'Reject', label: 'Reject', icon: X },
                    ] as const
                  ).map((btn) => {
                    const Icon = btn.icon;
                    return (
                      <button
                        key={btn.key}
                        type="button"
                        onClick={() => {
                          setActionType(btn.key);
                          if (btn.key === 'Partially Accept' || btn.key === 'Suggest Quantity') {
                            setActionQty(String(Math.max(1, Math.floor(selectedReq.requested_quantity / 2))));
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          actionType === btn.key
                            ? 'bg-[#1E6B57] text-white border-[#1E6B57]'
                            : 'bg-white text-[#253449] border-[#E7EDF2] hover:border-[#A8DCCB]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {btn.label}
                      </button>
                    );
                  })}
                </div>

                {actionType && (
                  <form onSubmit={handleProcessAction} className="space-y-3 pt-1">
                    {(actionType === 'Partially Accept' || actionType === 'Suggest Quantity') && (
                      <div>
                        <label className="block text-xs font-medium text-[#253449] mb-1">
                          {actionType === 'Partially Accept'
                            ? `Approved Quantity (max ${selectedReq.requested_quantity - 1} ${selectedReq.medicine_unit}) *`
                            : `Suggested Alternative Quantity (${selectedReq.medicine_unit}) *`}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={actionType === 'Partially Accept' ? selectedReq.requested_quantity - 1 : 10000}
                          required
                          value={actionQty}
                          onChange={(e) => setActionQty(e.target.value)}
                          className={inputClass}
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-[#253449] mb-1">
                        Response Note / Dispatch Instructions {actionType === 'Reject' ? '*' : '(Optional)'}
                      </label>
                      <textarea
                        rows={2}
                        required={actionType === 'Reject'}
                        value={actionNote}
                        onChange={(e) => setActionNote(e.target.value)}
                        placeholder="Add batch dispatch details, shelf-life note, or reason for rejection..."
                        className={inputClass}
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setActionType(null)} className={secondaryBtnClass}>
                        Cancel
                      </button>
                      <button type="submit" disabled={processing} className={primaryBtnClass}>
                        {processing ? 'Updating...' : `Confirm ${actionType}`}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* Requester Cancel Button */}
            {((user?.role === 'hospital' || user?.role === 'pharmacist') &&
              user.hospital_id === selectedReq.requester_hospital_id &&
              ['Pending', 'Under Review'].includes(selectedReq.status)) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => handleCancelRequest(selectedReq)}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#FCE5E5] text-[#991B1B] hover:bg-[#FAD2D2] transition-colors"
                >
                  Cancel Request
                </button>
              </div>
            )}

            {/* Action History Timeline */}
            <div>
              <div className="text-xs font-semibold text-[#253449] mb-2">Synchronized Action History</div>
              <div className="space-y-2.5 border-l-2 border-[#E7EDF2] pl-4 ml-1">
                {selectedReq.action_history.map((h, idx) => (
                  <div key={idx} className="text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#253449]">{h.action}</span>
                      <span className="text-[11px] text-[#718096]">{formatDateTime(h.timestamp)}</span>
                    </div>
                    <div className="text-[#4A5568] mt-0.5">{h.note}</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      {h.actorName} ({h.actorRole})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Request Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Inter-Hospital Medicine Request"
        subtitle="Submit a synchronized request to a verified hospital in the MedTrust network."
      >
        <form onSubmit={handleCreateRequest} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Supplying Hospital (Verified) *</label>
            <select
              required
              value={createForm.supplier_hospital_id}
              onChange={(e) => setCreateForm({ ...createForm, supplier_hospital_id: e.target.value })}
              className={inputClass}
            >
              <option value="">Select supplying hospital...</option>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.city})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Essential Medicine *</label>
            <select
              required
              value={createForm.medicine_id}
              onChange={(e) => setCreateForm({ ...createForm, medicine_id: e.target.value })}
              className={inputClass}
            >
              <option value="">Select medicine...</option>
              {medicines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.strength} · {m.unit})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Required Quantity *</label>
              <input
                type="number"
                min={1}
                required
                value={createForm.requested_quantity}
                onChange={(e) => setCreateForm({ ...createForm, requested_quantity: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Urgency *</label>
              <select
                value={createForm.urgency}
                onChange={(e) => setCreateForm({ ...createForm, urgency: e.target.value })}
                className={inputClass}
              >
                <option value="Routine">Routine</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Reason for Request *</label>
            <textarea
              required
              rows={3}
              value={createForm.reason}
              onChange={(e) => setCreateForm({ ...createForm, reason: e.target.value })}
              placeholder="Provide clinical urgency, current ward shortfall, or replenishment gap..."
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={creating} className={primaryBtnClass}>
              <Send className="w-4 h-4" />
              {creating ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
