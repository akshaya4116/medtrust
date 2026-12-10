import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Plus, Search, Send, Phone, Building2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDate } from '../lib/api';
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
import type { Hospital, InventoryItem, Medicine, RedistributionRecommendation } from '../types';

export function InventoryPage({
  mode,
  onNavigate,
  prefillRec,
  onClearPrefill,
}: {
  mode: 'mine' | 'availability' | 'add' | 'admin-all';
  onNavigate: (path: string) => void;
  prefillRec?: RedistributionRecommendation | null;
  onClearPrefill?: () => void;
}) {
  const { user, syncVersion, hasPermission, notify } = useAuth();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [sortBy, setSortBy] = useState<'name' | 'qty' | 'expiry' | 'risk'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Add Medicine form state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    hospital_id: user?.hospital_id || '',
    medicine_id: '',
    medicine_name: '',
    category: 'Emergency & Critical Care',
    generic_name: '',
    dosage_form: 'Vial',
    strength: '1 g',
    unit: 'Vials',
    batch_number: '',
    manufacturer: '',
    available_quantity: '100',
    minimum_required: '50',
    avg_daily_consumption: '10',
    lead_time_days: '4',
    expiry_date: '',
    reason: 'New pharmacy stock entry',
  });
  const [addSaving, setAddSaving] = useState(false);

  // Request Medicine modal state (for Medicine Availability)
  const [reqTarget, setReqTarget] = useState<InventoryItem | null>(null);
  const [reqForm, setReqForm] = useState({ quantity: '', urgency: 'High', reason: '' });
  const [reqSaving, setReqSaving] = useState(false);

  const scopeParam = mode === 'mine' ? 'mine' : mode === 'availability' ? 'network' : 'all';

  const load = async () => {
    setLoading(true);
    try {
      const [invRes, medRes] = await Promise.all([
        apiRequest<{ inventory: InventoryItem[] }>(`/inventory?scope=${scopeParam}`),
        apiRequest<{ medicines: Medicine[] }>('/medicines'),
      ]);
      setItems(invRes.inventory);
      setMedicines(medRes.medicines);
      if (user?.role === 'admin' && hasPermission('view_hospitals')) {
        const hRes = await apiRequest<{ hospitals: Hospital[] }>('/hospitals');
        setHospitals(hRes.hospitals);
      }
    } catch (err: any) {
      notify(err.message || 'Could not load inventory.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, mode]);

  // Auto-open request modal if navigated from a Stockout Prevention Recommendation
  useEffect(() => {
    if (prefillRec && mode === 'availability' && items.length > 0) {
      const match = items.find((i) => i.id === prefillRec.supplier_inventory_id) ||
        items.find((i) => i.hospital_id === prefillRec.supplier_hospital_id && i.medicine_id === prefillRec.medicine_id);
      if (match) {
        setReqTarget(match);
        setReqForm({
          quantity: String(prefillRec.recommended_transfer_qty),
          urgency: prefillRec.risk_level === 'Critical Risk' ? 'Critical' : 'High',
          reason: `Stockout prevention redistribution: ${prefillRec.rationale}`,
        });
        onClearPrefill?.();
      }
    }
  }, [prefillRec, mode, items]);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(items.map((i) => i.category)))],
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((i) => {
        if (categoryFilter !== 'All' && i.category !== categoryFilter) return false;
        if (statusFilter === 'Near Expiry' && !i.is_near_expiry) return false;
        if (statusFilter !== 'All' && statusFilter !== 'Near Expiry' && i.stock_status !== statusFilter) return false;
        if (!q) return true;
        return (
          i.medicine_name.toLowerCase().includes(q) ||
          i.batch_number.toLowerCase().includes(q) ||
          i.manufacturer.toLowerCase().includes(q) ||
          i.hospital_name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const dir = sortDir === 'asc' ? 1 : -1;
        if (sortBy === 'name') return a.medicine_name.localeCompare(b.medicine_name) * dir;
        if (sortBy === 'qty') return (a.available_quantity - b.available_quantity) * dir;
        if (sortBy === 'expiry') return a.expiry_date.localeCompare(b.expiry_date) * dir;
        return (a.days_until_stockout - b.days_until_stockout) * dir;
      });
  }, [items, search, categoryFilter, statusFilter, sortBy, sortDir]);

  const toggleSort = (col: 'name' | 'qty' | 'expiry' | 'risk') => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const handleAddMedicine = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddSaving(true);
    try {
      await apiRequest('/inventory', {
        method: 'POST',
        body: {
          ...addForm,
          hospital_id: user?.role === 'admin' ? addForm.hospital_id : user?.hospital_id,
          available_quantity: Number(addForm.available_quantity),
          minimum_required: Number(addForm.minimum_required),
          avg_daily_consumption: Number(addForm.avg_daily_consumption),
          lead_time_days: Number(addForm.lead_time_days),
        },
      });
      notify('Medicine batch added to inventory and logged in stock history.');
      setAddModalOpen(false);
      setAddForm({
        ...addForm,
        medicine_id: '',
        medicine_name: '',
        batch_number: '',
        manufacturer: '',
        available_quantity: '100',
        minimum_required: '50',
        expiry_date: '',
      });
      if (mode === 'add') {
        onNavigate('/inventory');
      } else {
        load();
      }
    } catch (err: any) {
      notify(err.message || 'Could not add medicine.', 'error');
    } finally {
      setAddSaving(false);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqTarget) return;
    setReqSaving(true);
    try {
      const res = await apiRequest<{ id: string }>('/requests', {
        method: 'POST',
        body: {
          supplier_hospital_id: reqTarget.hospital_id,
          medicine_id: reqTarget.medicine_id,
          inventory_id: reqTarget.id,
          requested_quantity: Number(reqForm.quantity),
          urgency: reqForm.urgency,
          reason: reqForm.reason,
        },
      });
      notify(`Request ${res.id} submitted to ${reqTarget.hospital_name}.`);
      setReqTarget(null);
      setReqForm({ quantity: '', urgency: 'High', reason: '' });
      onNavigate('/outgoing-requests');
    } catch (err: any) {
      notify(err.message || 'Unable to submit request.', 'error');
    } finally {
      setReqSaving(false);
    }
  };

  const canEdit =
    user?.role === 'pharmacist' ||
    user?.role === 'hospital' ||
    (user?.role === 'admin' && hasPermission('edit_inventory'));

  // Dedicated Add Medicine Screen (Pharmacist)
  if (mode === 'add') {
    return (
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Add Medicine Batch"
          subtitle="Register a new medicine or batch in your hospital pharmacy inventory. Automatically creates an audit transaction."
          action={
            <button type="button" onClick={() => onNavigate('/inventory')} className={secondaryBtnClass}>
              Back to Inventory
            </button>
          }
        />
        <SurfaceCard>
          <AddMedicineForm
            form={addForm}
            setForm={setAddForm}
            medicines={medicines}
            hospitals={hospitals}
            isAdmin={user?.role === 'admin'}
            saving={addSaving}
            onSubmit={handleAddMedicine}
          />
        </SurfaceCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          mode === 'availability'
            ? 'Network Medicine Availability'
            : mode === 'admin-all'
            ? 'Medicine Inventory Overview'
            : 'My Medicine Inventory'
        }
        subtitle={
          mode === 'availability'
            ? 'Discover verified nearby hospitals with available or surplus medicine stock and submit synchronized requests.'
            : 'Real-time batch quantities, minimum reserves, expiry tracking, and stockout risk indicators.'
        }
        action={
          <div className="flex items-center gap-2">
            {(user?.role === 'hospital' || user?.role === 'pharmacist') && mode === 'mine' && (
              <button type="button" onClick={() => onNavigate('/stock-updates')} className={secondaryBtnClass}>
                Stock Updates
              </button>
            )}
            {canEdit && mode !== 'availability' && (
              <button type="button" onClick={() => setAddModalOpen(true)} className={primaryBtnClass}>
                <Plus className="w-4 h-4" />
                Add Medicine Batch
              </button>
            )}
          </div>
        }
      />

      {/* Search & Filter Controls */}
      <SurfaceCard padding="p-4">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                mode === 'availability'
                  ? 'Search medicine, hospital, batch, or category...'
                  : 'Search medicine, batch number, or manufacturer...'
              }
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className={`${inputClass} md:w-52`}
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'All' ? 'All Categories' : c}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`${inputClass} md:w-44`}
          >
            <option value="All">All Stock Statuses</option>
            <option value="Surplus">Surplus</option>
            <option value="Adequate">Adequate</option>
            <option value="Low Stock">Low Stock</option>
            <option value="Critical">Critical</option>
            <option value="Near Expiry">Near Expiry (≤45d)</option>
            <option value="Expired">Expired</option>
          </select>
        </div>
      </SurfaceCard>

      {/* Data Table */}
      <SurfaceCard padding="p-0">
        {loading ? (
          <div className="p-6">
            <LoadingBlock rows={6} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No Matching Inventory Found"
              description="Try adjusting your search query or filters."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[11px] font-medium text-[#718096]">
                  {(mode === 'availability' || mode === 'admin-all') && (
                    <th className="py-3 pl-5 pr-3">Hospital</th>
                  )}
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-[#253449]"
                    >
                      Medicine <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">Batch & Mfg</th>
                  <th className="py-3 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('qty')}
                      className="inline-flex items-center gap-1 hover:text-[#253449]"
                    >
                      {mode === 'availability' ? 'Available / Surplus' : 'Available / Min'}
                      <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('expiry')}
                      className="inline-flex items-center gap-1 hover:text-[#253449]"
                    >
                      Expiry Date <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  {mode === 'availability' ? (
                    <th className="py-3 px-3 text-right">Distance</th>
                  ) : (
                    <th className="py-3 px-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('risk')}
                        className="inline-flex items-center gap-1 hover:text-[#253449]"
                      >
                        Stockout Est. <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  )}
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 pl-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EDF2] text-sm">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-[#F7F9FC]/80 transition-colors">
                    {(mode === 'availability' || mode === 'admin-all') && (
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="font-medium text-[#253449] flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-[#1E6B57] shrink-0" />
                          <span>{item.hospital_name}</span>
                        </div>
                        <div className="text-xs text-[#718096] mt-0.5">
                          {item.hospital_city} · {item.hospital_verification_status}
                          {item.hospital_phone ? ` · ${item.hospital_phone}` : ''}
                        </div>
                      </td>
                    )}
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-[#253449]">{item.medicine_name}</div>
                      <div className="text-xs text-[#718096]">
                        {item.category} · {item.strength} ({item.unit})
                      </div>
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="font-mono text-xs text-[#253449]">{item.batch_number}</div>
                      <div className="text-xs text-[#718096]">{item.manufacturer}</div>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums">
                      <div className="font-semibold text-[#253449]">{item.available_quantity}</div>
                      <div className="text-xs text-[#718096]">
                        {mode === 'availability'
                          ? `Surplus: ${item.surplus_quantity}`
                          : `Min: ${item.minimum_required}`}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-xs">
                      <div className={item.is_expired ? 'text-[#991B1B] font-semibold' : item.is_near_expiry ? 'text-[#92400E] font-semibold' : 'text-[#253449]'}>
                        {formatDate(item.expiry_date)}
                      </div>
                      <div className="text-[11px] text-[#718096]">
                        {item.is_expired ? 'Expired' : `${item.days_to_expiry}d left`}
                      </div>
                    </td>
                    {mode === 'availability' ? (
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-[#253449]">
                        {item.distance_km != null ? `${item.distance_km} km` : '—'}
                      </td>
                    ) : (
                      <td className="py-3.5 px-3 text-xs">
                        <div className="font-mono tabular-nums text-[#253449]">{item.days_until_stockout} days</div>
                        <div className="text-[11px] text-[#718096]">{item.risk_level}</div>
                      </td>
                    )}
                    <td className="py-3.5 px-3">
                      <StatusTag status={item.stock_status} />
                    </td>
                    <td className="py-3.5 pl-3 pr-5 text-right">
                      {mode === 'availability' ? (
                        <button
                          type="button"
                          disabled={item.is_expired || item.available_quantity <= 0}
                          onClick={() => {
                            setReqTarget(item);
                            setReqForm({
                              quantity: String(Math.max(10, Math.min(50, item.surplus_quantity || item.available_quantity))),
                              urgency: 'High',
                              reason: '',
                            });
                          }}
                          className={softMintBtnClass}
                        >
                          <Send className="w-3.5 h-3.5" />
                          Request
                        </button>
                      ) : canEdit ? (
                        <button
                          type="button"
                          onClick={() => onNavigate('/stock-updates')}
                          className={secondaryBtnClass}
                        >
                          Update Stock
                        </button>
                      ) : (
                        <span className="text-xs text-[#718096]">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>

      {/* Add Medicine Batch Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add New Medicine Batch"
        subtitle="Creates an inventory batch and records an initial Stock Added transaction."
        maxWidth="max-w-2xl"
      >
        <AddMedicineForm
          form={addForm}
          setForm={setAddForm}
          medicines={medicines}
          hospitals={hospitals}
          isAdmin={user?.role === 'admin'}
          saving={addSaving}
          onSubmit={handleAddMedicine}
          onCancel={() => setAddModalOpen(false)}
        />
      </Modal>

      {/* Request Medicine Modal */}
      <Modal
        open={Boolean(reqTarget)}
        onClose={() => setReqTarget(null)}
        title="Submit Medicine Request"
        subtitle={
          reqTarget
            ? `Requesting ${reqTarget.medicine_name} from ${reqTarget.hospital_name}`
            : undefined
        }
      >
        {reqTarget && (
          <form onSubmit={handleSubmitRequest} className="space-y-4">
            <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#718096]">Supplying Hospital</span>
                <span className="font-semibold text-[#253449]">{reqTarget.hospital_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#718096]">Available / Safe Surplus</span>
                <span className="font-mono font-semibold text-[#1E6B57]">
                  {reqTarget.available_quantity} / {reqTarget.surplus_quantity} {reqTarget.unit}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#718096]">Batch & Expiry</span>
                <span className="font-mono text-[#253449]">
                  {reqTarget.batch_number} · {formatDate(reqTarget.expiry_date)}
                </span>
              </div>
              {reqTarget.hospital_phone && (
                <div className="flex justify-between pt-1 border-t border-[#E7EDF2]">
                  <span className="text-[#718096] flex items-center gap-1">
                    <Phone className="w-3 h-3" /> Direct Contact
                  </span>
                  <span className="text-[#253449]">{reqTarget.hospital_contact} ({reqTarget.hospital_phone})</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">
                  Required Quantity ({reqTarget.unit}) *
                </label>
                <input
                  type="number"
                  min={1}
                  max={reqTarget.available_quantity}
                  required
                  value={reqForm.quantity}
                  onChange={(e) => setReqForm({ ...reqForm, quantity: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Urgency Level *</label>
                <select
                  value={reqForm.urgency}
                  onChange={(e) => setReqForm({ ...reqForm, urgency: e.target.value })}
                  className={inputClass}
                >
                  <option value="Routine">Routine</option>
                  <option value="High">High</option>
                  <option value="Critical">Critical</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Clinical Reason / Notes *</label>
              <textarea
                required
                rows={3}
                value={reqForm.reason}
                onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })}
                placeholder="Explain demand surge, patient care need, or replenishment delay..."
                className={inputClass}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReqTarget(null)} className={secondaryBtnClass}>
                Cancel
              </button>
              <button type="submit" disabled={reqSaving} className={primaryBtnClass}>
                <Send className="w-4 h-4" />
                {reqSaving ? 'Submitting...' : 'Submit Synchronized Request'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

function AddMedicineForm({
  form,
  setForm,
  medicines,
  hospitals,
  isAdmin,
  saving,
  onSubmit,
  onCancel,
}: {
  form: any;
  setForm: (f: any) => void;
  medicines: Medicine[];
  hospitals: Hospital[];
  isAdmin: boolean;
  saving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onCancel?: () => void;
}) {
  const isCustom = form.medicine_id === '__custom__';

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {isAdmin && (
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Hospital *</label>
          <select
            required
            value={form.hospital_id}
            onChange={(e) => setForm({ ...form, hospital_id: e.target.value })}
            className={inputClass}
          >
            <option value="">Select hospital...</option>
            {hospitals.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Medicine *</label>
          <select
            required
            value={form.medicine_id}
            onChange={(e) => setForm({ ...form, medicine_id: e.target.value })}
            className={inputClass}
          >
            <option value="">Select from catalog...</option>
            {medicines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.strength} · {m.unit})
              </option>
            ))}
            <option value="__custom__">+ Add New Custom Medicine</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Batch Number *</label>
          <input
            required
            value={form.batch_number}
            onChange={(e) => setForm({ ...form, batch_number: e.target.value })}
            placeholder="e.g. EPI-26Z10"
            className={`${inputClass} font-mono`}
          />
        </div>
      </div>

      {isCustom && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2]">
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">New Medicine Name *</label>
            <input
              required
              value={form.medicine_name}
              onChange={(e) => setForm({ ...form, medicine_name: e.target.value })}
              placeholder="e.g. Piperacillin-Tazobactam"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Category *</label>
            <select
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className={inputClass}
            >
              <option value="Emergency & Critical Care">Emergency & Critical Care</option>
              <option value="Antibiotics">Antibiotics</option>
              <option value="Cardiovascular">Cardiovascular</option>
              <option value="Endocrinology">Endocrinology</option>
              <option value="Analgesics & Antipyretics">Analgesics & Antipyretics</option>
              <option value="Respiratory">Respiratory</option>
              <option value="IV Fluids & Electrolytes">IV Fluids & Electrolytes</option>
              <option value="Maternal & Pediatric">Maternal & Pediatric</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Unit *</label>
            <input
              required
              value={form.unit}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
              placeholder="Vials / Ampoules / Strips"
              className={inputClass}
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Manufacturer *</label>
          <input
            required
            value={form.manufacturer}
            onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
            placeholder="e.g. Cipla Critical Care"
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Expiry Date *</label>
          <input
            type="date"
            required
            value={form.expiry_date}
            onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Available Qty *</label>
          <input
            type="number"
            min={0}
            required
            value={form.available_quantity}
            onChange={(e) => setForm({ ...form, available_quantity: e.target.value })}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Min Required *</label>
          <input
            type="number"
            min={0}
            required
            value={form.minimum_required}
            onChange={(e) => setForm({ ...form, minimum_required: e.target.value })}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Avg Daily Use</label>
          <input
            type="number"
            min={1}
            step="0.5"
            value={form.avg_daily_consumption}
            onChange={(e) => setForm({ ...form, avg_daily_consumption: e.target.value })}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#253449] mb-1">Lead Time (Days)</label>
          <input
            type="number"
            min={1}
            value={form.lead_time_days}
            onChange={(e) => setForm({ ...form, lead_time_days: e.target.value })}
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[#253449] mb-1">Initial Entry Reason *</label>
        <input
          required
          value={form.reason}
          onChange={(e) => setForm({ ...form, reason: e.target.value })}
          placeholder="e.g. Distributor GRN-2026-104 delivery"
          className={inputClass}
        />
      </div>

      <div className="flex justify-end gap-2 pt-2">
        {onCancel && (
          <button type="button" onClick={onCancel} className={secondaryBtnClass}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={saving} className={primaryBtnClass}>
          {saving ? 'Saving Batch...' : 'Save to Inventory'}
        </button>
      </div>
    </form>
  );
}
