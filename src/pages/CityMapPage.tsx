import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { ArrowRight, Building2, Info, MapPin, PackageCheck, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDate, formatDateTime } from '../lib/api';
import {
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { Hospital, InventoryItem, Transfer, TransferStatus } from '../types';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function routeColorForStatus(status: TransferStatus): string {
  switch (status) {
    case 'Pending':
    case 'Under Review':
      return '#D97706'; // Amber
    case 'Accepted':
    case 'Partially Accepted':
    case 'Preparing':
    case 'Ready for Dispatch':
      return '#2563EB'; // Blue
    case 'Dispatched':
    case 'In Transit':
      return '#0D9488'; // Teal
    case 'Delivered':
      return '#16A34A'; // Green
    case 'Rejected':
    case 'Cancelled':
    default:
      return '#DC2626'; // Red/Grey
  }
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dy = lat2 - lat1;
  const dx = (lng2 - lng1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  const rad = Math.atan2(dx, dy); // 0 = North, 90 = East
  return (rad * 180) / Math.PI;
}

function computeCurvedPoints(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  curveOffset = 0.008
): [number, number][] {
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dx = lng2 - lng1;
  const dy = lat2 - lat1;
  const len = Math.hypot(dx, dy) || 0.001;
  const ctrlLat = midLat + (dx / len) * curveOffset;
  const ctrlLng = midLng - (dy / len) * curveOffset;

  const pts: [number, number][] = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2;
    pts.push([lat, lng]);
  }
  return pts;
}

export function CityMapPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, syncVersion, hasPermission, notify } = useAuth();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);

  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Completed' | 'Rejected'>('All');
  const [hospitalFilter, setHospitalFilter] = useState('All');
  const [medicineFilter, setMedicineFilter] = useState('All');

  const [selectedHospital, setSelectedHospital] = useState<Hospital | null>(null);
  const [selectedTransfer, setSelectedTransfer] = useState<Transfer | null>(null);
  const [updating, setUpdating] = useState(false);

  const load = async () => {
    try {
      const [hRes, tRes, iRes] = await Promise.all([
        apiRequest<{ hospitals: Hospital[] }>('/hospitals'),
        apiRequest<{ transfers: Transfer[] }>('/transfers?scope=all'),
        apiRequest<{ inventory: InventoryItem[] }>('/inventory?scope=all'),
      ]);
      setHospitals(hRes.hospitals);
      setTransfers(tRes.transfers);
      setInventory(iRes.inventory);
      if (selectedTransfer) {
        setSelectedTransfer(tRes.transfers.find((tr) => tr.id === selectedTransfer.id) || null);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load map data.', 'error');
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion]);

  const medicinesInTransfers = useMemo(
    () => ['All', ...Array.from(new Set(transfers.map((t) => t.medicine_name)))],
    [transfers]
  );

  const filteredTransfers = useMemo(() => {
    return transfers.filter((t) => {
      if (statusFilter === 'Active' && ['Delivered', 'Cancelled', 'Rejected'].includes(t.status)) return false;
      if (statusFilter === 'Completed' && t.status !== 'Delivered') return false;
      if (statusFilter === 'Rejected' && !['Cancelled', 'Rejected'].includes(t.status)) return false;
      if (
        hospitalFilter !== 'All' &&
        t.sender_hospital_id !== hospitalFilter &&
        t.receiver_hospital_id !== hospitalFilter
      ) {
        return false;
      }
      if (medicineFilter !== 'All' && t.medicine_name !== medicineFilter) return false;
      return true;
    });
  }, [transfers, statusFilter, hospitalFilter, medicineFilter]);

  // Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [17.432, 78.442],
      zoom: 12,
      zoomControl: true,
    });

    // Standard OpenStreetMap tiles
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Re-render markers and dotted directional transfer routes whenever data/filters change
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    // 1. Draw directional dotted transfer routes first
    filteredTransfers.forEach((t, idx) => {
      const color = routeColorForStatus(t.status);
      const isActive = !['Delivered', 'Cancelled', 'Rejected'].includes(t.status);
      const offset = (idx % 2 === 0 ? 1 : -1) * (0.007 + (idx % 3) * 0.004);
      const pts = computeCurvedPoints(t.sender_lat, t.sender_lng, t.receiver_lat, t.receiver_lng, offset);

      // Subtle wider invisible hit area for effortless clicking
      const hitLine = L.polyline(pts, {
        color: 'transparent',
        weight: 16,
        interactive: true,
      }).addTo(group);

      // Visible dotted/dashed directional route line
      const dashedLine = L.polyline(pts, {
        color,
        weight: selectedTransfer?.id === t.id ? 4.5 : 3,
        opacity: selectedTransfer?.id === t.id ? 1 : 0.85,
        dashArray: '7, 8',
        className: isActive ? 'transfer-route-animated' : '',
      }).addTo(group);

      // Compute directional arrowhead at 55% along the curved route
      const midIdx = Math.floor(pts.length * 0.55);
      const p1 = pts[midIdx - 1];
      const p2 = pts[midIdx + 1] || pts[pts.length - 1];
      const angle = computeBearingDeg(p1[0], p1[1], p2[0], p2[1]);

      const arrowIcon = L.divIcon({
        className: '',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div style="width:24px;height:24px;display:flex;align-items:center;justify-content:center;transform:rotate(${angle}deg);cursor:pointer;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <path d="M12 2L20 20L12 15.5L4 20L12 2Z" fill="${color}" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
          </svg>
        </div>`,
      });

      const arrowMarker = L.marker(pts[midIdx], { icon: arrowIcon, interactive: true }).addTo(group);

      const handleSelectTransfer = () => {
        setSelectedHospital(null);
        setSelectedTransfer(t);
      };

      hitLine.on('click', handleSelectTransfer);
      dashedLine.on('click', handleSelectTransfer);
      arrowMarker.on('click', handleSelectTransfer);

      hitLine.bindTooltip(
        `${escapeHtml(t.id)}: ${escapeHtml(t.medicine_name)} (${t.quantity} ${escapeHtml(t.medicine_unit)}) — ${escapeHtml(t.sender_hospital_name)} → ${escapeHtml(t.receiver_hospital_name)} [${escapeHtml(t.status)}]`,
        { sticky: true }
      );
    });

    // 2. Draw hospital markers
    hospitals.forEach((h) => {
      const isVerified = h.verification_status === 'Verified';
      const isRejected = h.verification_status === 'Rejected';
      const fill = isVerified ? '#1E6B57' : isRejected ? '#94A3B8' : '#D97706';
      const ring = isVerified ? '#A8DCCB' : isRejected ? '#E2E8F0' : '#FFF1D6';
      const isSelected = selectedHospital?.id === h.id;

      const icon = L.divIcon({
        className: '',
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        html: `<div style="
          width:${isSelected ? 36 : 30}px;
          height:${isSelected ? 36 : 30}px;
          border-radius:999px;
          background:#FFFFFF;
          border:3px solid ${fill};
          box-shadow:0 0 0 4px ${ring}, 0 4px 10px rgba(37,52,73,0.18);
          display:flex;
          align-items:center;
          justify-content:center;
          color:${fill};
          font-weight:700;
          font-size:13px;
          cursor:pointer;
        ">+</div>`,
      });

      const marker = L.marker([h.latitude, h.longitude], { icon }).addTo(group);
      marker.bindTooltip(`${escapeHtml(h.name)} (${escapeHtml(h.verification_status)})`, { direction: 'top', offset: [0, -14] });
      marker.on('click', () => {
        setSelectedTransfer(null);
        setSelectedHospital(h);
      });
    });
  }, [hospitals, filteredTransfers, selectedHospital?.id, selectedTransfer?.id]);

  const handleQuickTransferStatus = async (t: Transfer, nextStatus: TransferStatus) => {
    setUpdating(true);
    try {
      await apiRequest(`/transfers/${t.id}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      notify(`Transfer ${t.id} updated to ${nextStatus}. Map route updated.`);
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not update transfer.', 'error');
    } finally {
      setUpdating(false);
    }
  };

  const selectedHospInv = useMemo(
    () => (selectedHospital ? inventory.filter((i) => i.hospital_id === selectedHospital.id) : []),
    [selectedHospital, inventory]
  );

  const selectedHospTransfers = useMemo(
    () =>
      selectedHospital
        ? transfers.filter(
            (t) => t.sender_hospital_id === selectedHospital.id || t.receiver_hospital_id === selectedHospital.id
          )
        : [],
    [selectedHospital, transfers]
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hyderabad Hospital Network & Transfer Map"
        subtitle="Interactive visualization of registered demo hospitals and directional dotted medicine transfer routes."
        action={
          <button type="button" onClick={() => onNavigate('/transfers')} className={secondaryBtnClass}>
            <Truck className="w-4 h-4 text-[#1E6B57]" />
            Open Transfer List
          </button>
        }
      />

      {/* Prototype Disclosure & Legend */}
      <div className="bg-white rounded-xl border border-[#E7EDF2] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-2.5 text-xs text-[#4A5568]">
          <Info className="w-4 h-4 text-[#1D557A] shrink-0 mt-0.5" />
          <span>
            <strong>Simulated Route Visualization (Prototype Feature):</strong> Directional dotted lines represent scheduled and active hospital-to-hospital transfers in Hyderabad—not live vehicle GPS tracking.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs text-[#253449] shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#D97706]" /> Pending
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#2563EB]" /> Accepted / Preparing
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#0D9488]" /> Dispatched / In Transit
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#16A34A]" /> Delivered
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-[#DC2626]" /> Rejected / Cancelled
          </span>
        </div>
      </div>

      {/* Filters */}
      <SurfaceCard padding="p-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#F7F9FC] border border-[#E7EDF2] rounded-lg md:col-span-2">
            {(['All', 'Active', 'Completed', 'Rejected'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  statusFilter === tab ? 'bg-white text-[#253449] shadow-xs' : 'text-[#718096] hover:text-[#253449]'
                }`}
              >
                {tab === 'Rejected' ? 'Rejected / Cancelled' : tab}
              </button>
            ))}
          </div>
          <select value={hospitalFilter} onChange={(e) => setHospitalFilter(e.target.value)} className={inputClass}>
            <option value="All">All Hospitals</option>
            {hospitals.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
          <select value={medicineFilter} onChange={(e) => setMedicineFilter(e.target.value)} className={inputClass}>
            {medicinesInTransfers.map((m) => (
              <option key={m} value={m}>
                {m === 'All' ? 'All Medicines' : m}
              </option>
            ))}
          </select>
        </div>
      </SurfaceCard>

      {/* Map + Contextual Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-[#E7EDF2] overflow-hidden shadow-[0_1px_3px_rgba(37,52,73,0.04)]">
          <div ref={mapContainerRef} className="w-full h-[540px]" />
        </div>

        <SurfaceCard className="lg:col-span-4 flex flex-col justify-between max-h-[542px] overflow-y-auto">
          {selectedTransfer ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E7EDF2]">
                <div>
                  <div className="font-mono text-xs text-[#1D557A] font-semibold">{selectedTransfer.id}</div>
                  <h3 className="text-base font-bold text-[#253449] mt-0.5">{selectedTransfer.medicine_name}</h3>
                </div>
                <StatusTag status={selectedTransfer.status} />
              </div>

              <div className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs space-y-2">
                <div className="flex items-center gap-2 font-semibold text-[#253449]">
                  <span>{selectedTransfer.sender_hospital_name}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#1E6B57] shrink-0" />
                  <span>{selectedTransfer.receiver_hospital_name}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E7EDF2]">
                  <div>
                    <span className="text-[#718096] block">Request ID</span>
                    <span className="font-mono text-[#253449]">{selectedTransfer.request_id}</span>
                  </div>
                  <div>
                    <span className="text-[#718096] block">Quantity</span>
                    <span className="font-mono font-semibold text-[#1E6B57]">
                      {selectedTransfer.quantity} {selectedTransfer.medicine_unit}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#718096] block">Batch Number</span>
                    <span className="font-mono text-[#253449]">{selectedTransfer.batch_number}</span>
                  </div>
                  <div>
                    <span className="text-[#718096] block">Transfer Date</span>
                    <span className="text-[#253449]">{formatDate(selectedTransfer.created_at)}</span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-[#718096] block">Responsible Pharmacist</span>
                    <span className="text-[#253449]">{selectedTransfer.responsible_pharmacist_name || 'Assigned'}</span>
                  </div>
                </div>
              </div>

              {selectedTransfer.notes && (
                <div className="text-xs text-[#4A5568]">
                  <span className="font-semibold text-[#253449]">Notes: </span>
                  {selectedTransfer.notes}
                </div>
              )}

              {/* Quick status update directly on map */}
              {!['Delivered', 'Cancelled', 'Rejected'].includes(selectedTransfer.status) && (
                <div className="pt-2 border-t border-[#E7EDF2] space-y-2">
                  <div className="text-xs font-semibold text-[#253449]">Update Transfer Route Status</div>
                  <div className="flex flex-wrap gap-2">
                    {(((user?.role === 'hospital' || user?.role === 'pharmacist') &&
                      user.hospital_id === selectedTransfer.sender_hospital_id) ||
                      (user?.role === 'admin' && hasPermission('manage_transfers'))) && (
                      <>
                        {selectedTransfer.status === 'Accepted' && (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => handleQuickTransferStatus(selectedTransfer, 'Preparing')}
                            className={softMintBtnClass}
                          >
                            Mark Preparing
                          </button>
                        )}
                        {['Accepted', 'Preparing', 'Ready for Dispatch'].includes(selectedTransfer.status) && (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => handleQuickTransferStatus(selectedTransfer, 'Dispatched')}
                            className={softMintBtnClass}
                          >
                            Mark Dispatched
                          </button>
                        )}
                        {selectedTransfer.status === 'Dispatched' && (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => handleQuickTransferStatus(selectedTransfer, 'In Transit')}
                            className={softMintBtnClass}
                          >
                            Mark In Transit
                          </button>
                        )}
                      </>
                    )}
                    {(((user?.role === 'hospital' || user?.role === 'pharmacist') &&
                      user.hospital_id === selectedTransfer.receiver_hospital_id) ||
                      (user?.role === 'admin' && hasPermission('manage_transfers'))) &&
                      ['Ready for Dispatch', 'Dispatched', 'In Transit'].includes(selectedTransfer.status) && (
                        <button
                          type="button"
                          disabled={updating}
                          onClick={() => handleQuickTransferStatus(selectedTransfer, 'Delivered')}
                          className={primaryBtnClass}
                        >
                          <PackageCheck className="w-4 h-4" />
                          Confirm Delivery
                        </button>
                      )}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setSelectedTransfer(null)}
                className={`${secondaryBtnClass} w-full`}
              >
                Back to Transfer Routes List
              </button>
            </div>
          ) : selectedHospital ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E7EDF2]">
                <div>
                  <div className="flex items-center gap-1.5 text-xs text-[#1E6B57] font-medium">
                    <Building2 className="w-3.5 h-3.5" />
                    <span>{selectedHospital.city}, {selectedHospital.state}</span>
                  </div>
                  <h3 className="text-base font-bold text-[#253449] mt-0.5">{selectedHospital.name}</h3>
                </div>
                <StatusTag status={selectedHospital.verification_status} />
              </div>

              <div className="text-xs text-[#4A5568] space-y-1">
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#718096]" />
                  <span>{selectedHospital.address}</span>
                </div>
                <div>Contact: {selectedHospital.contact_person} · {selectedHospital.phone}</div>
                <div className="font-mono text-[#718096]">Reg: {selectedHospital.registration_number} · {selectedHospital.beds} beds</div>
              </div>

              <div>
                <div className="text-xs font-semibold text-[#253449] mb-2">
                  Available Stock Summary ({selectedHospInv.length} batches)
                </div>
                {selectedHospInv.length === 0 ? (
                  <p className="text-xs text-[#718096]">No inventory batches published for this facility.</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {selectedHospInv.map((item) => (
                      <div key={item.id} className="flex items-center justify-between text-xs py-1.5 border-b border-[#E7EDF2] last:border-b-0">
                        <span className="text-[#253449] font-medium truncate pr-2">{item.medicine_name}</span>
                        <span className="font-mono tabular-nums text-[#4A5568] whitespace-nowrap">
                          {item.available_quantity} {item.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="text-xs font-semibold text-[#253449] mb-1.5">
                  Related Transfers ({selectedHospTransfers.length})
                </div>
                <div className="space-y-1.5">
                  {selectedHospTransfers.slice(0, 4).map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => {
                        setSelectedHospital(null);
                        setSelectedTransfer(tr);
                      }}
                      className="w-full text-left p-2 rounded-lg bg-[#F7F9FC] hover:bg-[#EDF5FC] transition-colors text-xs flex items-center justify-between"
                    >
                      <span className="truncate pr-2 font-medium text-[#253449]">
                        {tr.id} · {tr.medicine_name}
                      </span>
                      <StatusTag status={tr.status} />
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedHospital(null)}
                className={`${secondaryBtnClass} w-full`}
              >
                Close Hospital Details
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <h3 className="text-base font-semibold text-[#253449]">
                  Visible Transfer Routes ({filteredTransfers.length})
                </h3>
                <p className="text-xs text-[#718096] mt-0.5">
                  Click any hospital marker or dotted directional route on the map—or select a transfer below.
                </p>
              </div>
              <div className="space-y-2.5">
                {filteredTransfers.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTransfer(t)}
                    className="w-full text-left p-3 rounded-xl border border-[#E7EDF2] hover:border-[#A8DCCB] hover:bg-[#F7F9FC] transition-all"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#1D557A]">{t.id}</span>
                      <StatusTag status={t.status} />
                    </div>
                    <div className="text-xs font-semibold text-[#253449] mt-1">
                      {t.medicine_name} ({t.quantity} {t.medicine_unit})
                    </div>
                    <div className="text-[11px] text-[#718096] mt-0.5">
                      {t.sender_hospital_name} → {t.receiver_hospital_name}
                    </div>
                    <div className="text-[11px] text-[#94A3B8] mt-0.5">
                      Updated {formatDateTime(t.updated_at)}
                    </div>
                  </button>
                ))}
                {filteredTransfers.length === 0 && (
                  <p className="text-xs text-[#718096] py-6 text-center">
                    No transfer routes match the active filters.
                  </p>
                )}
              </div>
            </div>
          )}
        </SurfaceCard>
      </div>
    </div>
  );
}
