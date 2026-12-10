import React, { useEffect, useMemo, useState } from 'react';
import { Building2, MapPin, Phone, Search, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import {
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { Hospital, InventoryItem } from '../types';

export function NetworkPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, syncVersion, notify } = useAuth();
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState<'All' | 'Has Surplus' | 'Has Shortage'>('All');
  const [selectedHosp, setSelectedHosp] = useState<Hospital | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [hRes, invRes] = await Promise.all([
        apiRequest<{ hospitals: Hospital[] }>('/hospitals?verified=true'),
        user?.role === 'reviewer'
          ? Promise.resolve({ inventory: [] as InventoryItem[] })
          : apiRequest<{ inventory: InventoryItem[] }>('/inventory?scope=all'),
      ]);
      setHospitals(hRes.hospitals);
      setInventory(invRes.inventory);
    } catch (err: any) {
      notify(err.message || 'Unable to load hospital network.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, user?.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hospitals.filter((h) => {
      const hInv = inventory.filter((i) => i.hospital_id === h.id);
      if (availabilityFilter === 'Has Surplus' && (h.stats?.surplusCount || 0) === 0) return false;
      if (
        availabilityFilter === 'Has Shortage' &&
        (h.stats?.lowStockCount || 0) + (h.stats?.criticalStockCount || 0) === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q) ||
        h.address.toLowerCase().includes(q) ||
        hInv.some((i) => i.medicine_name.toLowerCase().includes(q))
      );
    });
  }, [hospitals, inventory, search, availabilityFilter]);

  const selectedInv = useMemo(
    () => (selectedHosp ? inventory.filter((i) => i.hospital_id === selectedHosp.id) : []),
    [selectedHosp, inventory]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Verified Hospital Network"
        subtitle="Discover verified partner hospitals in Hyderabad, inspect surplus availability, and coordinate rapid stock redistribution."
        action={
          user?.role === 'hospital' ? (
            <button type="button" onClick={() => onNavigate('/availability')} className={softMintBtnClass}>
              <Send className="w-4 h-4" />
              Browse Medicine Availability
            </button>
          ) : undefined
        }
      />

      <SurfaceCard padding="p-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by hospital name, locality, city, or available medicine..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={availabilityFilter}
            onChange={(e) => setAvailabilityFilter(e.target.value as any)}
            className={`${inputClass} sm:w-48`}
          >
            <option value="All">All Verified Hospitals</option>
            <option value="Has Surplus">With Surplus Stock</option>
            <option value="Has Shortage">Experiencing Shortage</option>
          </select>
        </div>
      </SurfaceCard>

      {loading ? (
        <SurfaceCard>
          <LoadingBlock rows={4} />
        </SurfaceCard>
      ) : filtered.length === 0 ? (
        <SurfaceCard>
          <EmptyState title="No Matching Hospitals" description="Try broadening your search criteria." />
        </SurfaceCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filtered.map((h) => {
            const hInv = inventory.filter((i) => i.hospital_id === h.id);
            const surplusMeds = hInv.filter((i) => i.stock_status === 'Surplus');
            const shortageMeds = hInv.filter((i) => i.stock_status === 'Critical' || i.stock_status === 'Low Stock');

            return (
              <SurfaceCard key={h.id} className="flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-[#1E6B57]" />
                        <h3 className="text-base font-bold text-[#253449]">{h.name}</h3>
                      </div>
                      <div className="text-xs text-[#718096] mt-1 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {h.address}, {h.city}, {h.state}
                        </span>
                      </div>
                    </div>
                    <StatusTag status={h.verification_status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#4A5568]">
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3.5 h-3.5 text-[#718096]" /> {h.phone}
                    </span>
                    <span>Contact: {h.contact_person}</span>
                    <span className="font-mono">{h.beds} beds</span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 pt-3 border-t border-[#E7EDF2] text-center">
                    <div className="bg-[#F7F9FC] rounded-lg p-2">
                      <div className="text-xs font-mono font-bold text-[#253449] tabular-nums">
                        {h.stats?.totalMedicines ?? 0}
                      </div>
                      <div className="text-[11px] text-[#718096]">Medicines</div>
                    </div>
                    <div className="bg-[#EAF7F1] rounded-lg p-2">
                      <div className="text-xs font-mono font-bold text-[#166534] tabular-nums">
                        {h.stats?.surplusCount ?? 0}
                      </div>
                      <div className="text-[11px] text-[#1E6B57]">Surplus</div>
                    </div>
                    <div className="bg-[#FCE5E5]/70 rounded-lg p-2">
                      <div className="text-xs font-mono font-bold text-[#991B1B] tabular-nums">
                        {(h.stats?.lowStockCount ?? 0) + (h.stats?.criticalStockCount ?? 0)}
                      </div>
                      <div className="text-[11px] text-[#991B1B]">Shortages</div>
                    </div>
                    <div className="bg-[#EDF5FC] rounded-lg p-2">
                      <div className="text-xs font-mono font-bold text-[#1D557A] tabular-nums">
                        {h.stats?.activeTransfersCount ?? 0}
                      </div>
                      <div className="text-[11px] text-[#1D557A]">Transfers</div>
                    </div>
                  </div>

                  {surplusMeds.length > 0 && (
                    <div className="text-xs text-[#4A5568]">
                      <span className="font-semibold text-[#1E6B57]">Shareable surplus: </span>
                      {surplusMeds
                        .slice(0, 3)
                        .map((m) => `${m.medicine_name} (+${m.surplus_quantity})`)
                        .join(' · ')}
                    </div>
                  )}
                  {shortageMeds.length > 0 && (
                    <div className="text-xs text-[#991B1B]">
                      <span className="font-semibold">Shortages: </span>
                      {shortageMeds
                        .slice(0, 3)
                        .map((m) => m.medicine_name)
                        .join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#E7EDF2]">
                  <span className="text-xs font-mono text-[#718096]">Reg: {h.registration_number}</span>
                  <div className="flex items-center gap-2">
                    {user?.role !== 'reviewer' && (
                      <button type="button" onClick={() => setSelectedHosp(h)} className={secondaryBtnClass}>
                        Inspect Stock
                      </button>
                    )}
                    {user?.role === 'hospital' && h.id !== user.hospital_id && (
                      <button type="button" onClick={() => onNavigate('/availability')} className={softMintBtnClass}>
                        Request Medicine
                      </button>
                    )}
                  </div>
                </div>
              </SurfaceCard>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(selectedHosp)}
        onClose={() => setSelectedHosp(null)}
        title={selectedHosp?.name || ''}
        subtitle={selectedHosp ? `${selectedHosp.address}, ${selectedHosp.city} · ${selectedHosp.phone}` : undefined}
        maxWidth="max-w-3xl"
      >
        {selectedHosp && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs text-[#4A5568]">
              {selectedHosp.facilities.map((f) => (
                <span key={f} className="px-2.5 py-1 rounded-md bg-[#F7F9FC] border border-[#E7EDF2]">
                  {f}
                </span>
              ))}
            </div>
            {selectedInv.length === 0 ? (
              <EmptyState title="No Public Inventory" description="This facility has no recorded batches yet." />
            ) : (
              <div className="overflow-x-auto border border-[#E7EDF2] rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F7F9FC] border-b border-[#E7EDF2] text-[#718096]">
                    <tr>
                      <th className="py-2.5 px-3">Medicine</th>
                      <th className="py-2.5 px-3">Batch</th>
                      <th className="py-2.5 px-3 text-right">Available</th>
                      <th className="py-2.5 px-3 text-right">Surplus</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7EDF2]">
                    {selectedInv.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2.5 px-3 font-medium text-[#253449]">{item.medicine_name}</td>
                        <td className="py-2.5 px-3 font-mono text-[#718096]">{item.batch_number}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {item.available_quantity} {item.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#166534]">
                          {item.surplus_quantity}
                        </td>
                        <td className="py-2.5 px-3">
                          <StatusTag status={item.stock_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
