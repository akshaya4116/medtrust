import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, downloadCsv, formatDate, formatDateTime } from '../lib/api';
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
import type { InventoryItem, StockTransaction, StockUpdateType } from '../types';

const UPDATE_TYPES: StockUpdateType[] = [
  'Stock Added',
  'Stock Reduced',
  'Inventory Correction',
  'Medicine Received',
  'Medicine Dispatched',
  'Medicine Expired',
  'Damaged Stock',
];

interface ParsedImportRow {
  rowIndex: number;
  medicine_name: string;
  category: string;
  batch_number: string;
  manufacturer: string;
  available_quantity: number | string;
  minimum_required: number | string;
  expiry_date: string;
  unit: string;
  errors: string[];
}

export function StockUpdatesPage({ historyOnly = false }: { historyOnly?: boolean }) {
  const { syncVersion, notify } = useAuth();
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [loading, setLoading] = useState(true);

  // Stock Update Form
  const [selectedInvId, setSelectedInvId] = useState('');
  const [updatedQty, setUpdatedQty] = useState('');
  const [updateType, setUpdateType] = useState<StockUpdateType>('Stock Added');
  const [batchNumber, setBatchNumber] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [minReq, setMinReq] = useState('');
  const [reason, setReason] = useState('');
  const [supportingDoc, setSupportingDoc] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // History Search & Filters
  const [histSearch, setHistSearch] = useState('');
  const [histType, setHistType] = useState('All');
  const [histUser, setHistUser] = useState('All');
  const [histDate, setHistDate] = useState('');

  // CSV/Excel Upload Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<'add_new' | 'update_existing'>('add_new');
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [invRes, txnRes] = await Promise.all([
        apiRequest<{ inventory: InventoryItem[] }>('/inventory?scope=mine'),
        apiRequest<{ transactions: StockTransaction[] }>('/stock-transactions'),
      ]);
      setInventory(invRes.inventory);
      setTransactions(txnRes.transactions);
      if (!selectedInvId && invRes.inventory.length > 0) {
        selectItem(invRes.inventory[0]);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load stock updates.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion]);

  const selectedInv = useMemo(
    () => inventory.find((i) => i.id === selectedInvId) || null,
    [inventory, selectedInvId]
  );

  const selectItem = (item: InventoryItem) => {
    setSelectedInvId(item.id);
    setUpdatedQty(String(item.available_quantity));
    setBatchNumber(item.batch_number);
    setManufacturer(item.manufacturer);
    setExpiryDate(item.expiry_date);
    setMinReq(String(item.minimum_required));
  };

  const qtyDiff = selectedInv && updatedQty !== '' ? Number(updatedQty) - selectedInv.available_quantity : 0;

  const handleSaveStockUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInv) return;
    setSubmitting(true);
    try {
      const res = await apiRequest<{ transactionId: string }>('/stock-updates', {
        method: 'POST',
        body: {
          inventory_id: selectedInv.id,
          updated_quantity: Number(updatedQty),
          update_type: updateType,
          batch_number: batchNumber,
          manufacturer,
          expiry_date: expiryDate,
          minimum_required: Number(minReq),
          reason,
          supporting_doc: supportingDoc || null,
        },
      });
      notify(`Stock updated (${res.transactionId}). Dashboard and history synchronized.`);
      setReason('');
      setSupportingDoc('');
      await load();
    } catch (err: any) {
      notify(err.message || 'Stock update failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // --- CSV / Excel Template & Parsing ---
  const downloadSampleTemplate = (format: 'csv' | 'xlsx') => {
    const sampleData = [
      {
        medicine_name: 'Epinephrine Injection',
        category: 'Emergency & Critical Care',
        batch_number: 'EPI-26NEW1',
        manufacturer: 'Cipla Critical Care',
        available_quantity: 120,
        minimum_required: 60,
        expiry_date: '2027-08-15',
        unit: 'Ampoules',
      },
      {
        medicine_name: 'Ceftriaxone IV',
        category: 'Antibiotics',
        batch_number: 'CEF-26NEW2',
        manufacturer: 'Sun Pharma',
        available_quantity: 180,
        minimum_required: 90,
        expiry_date: '2027-06-30',
        unit: 'Vials',
      },
    ];

    if (format === 'csv') {
      downloadCsv(
        'medtrust_inventory_template.csv',
        Object.keys(sampleData[0]),
        sampleData.map((r) => Object.values(r))
      );
    } else {
      const ws = XLSX.utils.json_to_sheet(sampleData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
      XLSX.writeFile(wb, 'medtrust_inventory_template.xlsx');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(csv|xlsx|xls)$/i.test(file.name)) {
      notify('Unsupported file format. Please upload a .csv, .xlsx, or .xls file.', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify('File exceeds the 2 MB upload limit. Split large inventories into smaller batches.', 'error');
      return;
    }
    setImportFileName(file.name);
    setImportResult(null);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

      const seenKeys = new Set<string>();
      const existingKeys = new Set(inventory.map((i) => `${i.medicine_name.toLowerCase()}::${i.batch_number.toUpperCase()}`));

      const validated: ParsedImportRow[] = rawRows.map((raw, idx) => {
        const medicine_name = String(raw.medicine_name || raw['Medicine Name'] || '').trim();
        const category = String(raw.category || raw['Category'] || 'Emergency & Critical Care').trim();
        const batch_number = String(raw.batch_number || raw['Batch Number'] || '').trim().toUpperCase();
        const manufacturer = String(raw.manufacturer || raw['Manufacturer'] || '').trim();
        const available_quantity = raw.available_quantity ?? raw['Available Quantity'] ?? '';
        const minimum_required = raw.minimum_required ?? raw['Minimum Required'] ?? '';
        const expiry_date = String(raw.expiry_date || raw['Expiry Date'] || '').trim();
        const unit = String(raw.unit || raw['Unit'] || 'Units').trim();

        const errs: string[] = [];
        if (!medicine_name) errs.push('Missing medicine name');
        if (!batch_number) errs.push('Missing batch number');
        if (!manufacturer) errs.push('Missing manufacturer');
        const qNum = Number(available_quantity);
        const mNum = Number(minimum_required);
        if (available_quantity === '' || !Number.isFinite(qNum) || qNum < 0) errs.push('Invalid available quantity');
        if (minimum_required === '' || !Number.isFinite(mNum) || mNum < 0) errs.push('Invalid min required');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry_date) || isNaN(Date.parse(expiry_date))) {
          errs.push('Invalid expiry date (use YYYY-MM-DD)');
        }
        const key = `${medicine_name.toLowerCase()}::${batch_number}`;
        if (medicine_name && batch_number) {
          if (seenKeys.has(key)) errs.push('Duplicate row in file');
          seenKeys.add(key);
          if (importMode === 'add_new' && existingKeys.has(key)) {
            errs.push('Batch already exists (switch to Update Existing to modify)');
          }
        }

        return {
          rowIndex: idx + 1,
          medicine_name,
          category,
          batch_number,
          manufacturer,
          available_quantity,
          minimum_required,
          expiry_date,
          unit,
          errors: errs,
        };
      });

      setParsedRows(validated);
    } catch {
      notify('Could not parse file. Please upload a valid CSV or Excel (.xlsx) file.', 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (parsedRows.length === 0) return;
    setImporting(true);
    try {
      const res = await apiRequest('/inventory/bulk-import', {
        method: 'POST',
        body: {
          mode: importMode,
          rows: parsedRows.map((r) => ({
            medicine_name: r.medicine_name,
            category: r.category,
            batch_number: r.batch_number,
            manufacturer: r.manufacturer,
            available_quantity: Number(r.available_quantity),
            minimum_required: Number(r.minimum_required),
            expiry_date: r.expiry_date,
            unit: r.unit,
          })),
        },
      });
      setImportResult(res);
      notify(
        `Import complete: ${res.summary.addedCount} added, ${res.summary.updatedCount} updated, ${res.summary.errorCount} rejected.`
      );
      await load();
    } catch (err: any) {
      notify(err.message || 'Bulk import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  // Statistics
  const stats = useMemo(() => {
    const additions = transactions.filter((t) =>
      ['Stock Added', 'Medicine Received'].includes(t.update_type)
    ).length;
    const reductions = transactions.filter((t) =>
      ['Stock Reduced', 'Medicine Dispatched', 'Medicine Expired', 'Damaged Stock'].includes(t.update_type)
    ).length;
    const corrections = transactions.filter((t) => t.update_type === 'Inventory Correction').length;
    const lowAlerts = inventory.filter((i) => i.stock_status === 'Low Stock' || i.stock_status === 'Critical');
    const expiryAlerts = inventory.filter((i) => i.is_near_expiry || i.is_expired);
    return { additions, reductions, corrections, lowAlerts, expiryAlerts };
  }, [transactions, inventory]);

  const uniqueUsers = useMemo(
    () => ['All', ...Array.from(new Set(transactions.map((t) => t.updated_by_name)))],
    [transactions]
  );

  const filteredTxns = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (histType !== 'All' && t.update_type !== histType) return false;
      if (histUser !== 'All' && t.updated_by_name !== histUser) return false;
      if (histDate && !t.created_at.startsWith(histDate)) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.medicine_name.toLowerCase().includes(q) ||
        t.batch_number.toLowerCase().includes(q) ||
        t.reason.toLowerCase().includes(q) ||
        (t.related_request_id || '').toLowerCase().includes(q) ||
        (t.related_transfer_id || '').toLowerCase().includes(q)
      );
    });
  }, [transactions, histSearch, histType, histUser, histDate]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={historyOnly ? 'Stock Update History' : 'Stock Updates & Ledger'}
        subtitle={
          historyOnly
            ? 'Complete immutable audit history of every stock addition, reduction, correction, and transfer settlement.'
            : 'Record manual stock adjustments, monitor low-stock & near-expiry alerts, and import inventory via validated CSV/Excel.'
        }
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'medtrust_stock_history.csv',
                  [
                    'Transaction ID',
                    'Medicine',
                    'Batch',
                    'Prev Qty',
                    'Updated Qty',
                    'Diff',
                    'Update Type',
                    'Updated By',
                    'Date',
                    'Reason',
                    'Request ID',
                    'Transfer ID',
                  ],
                  filteredTxns.map((t) => [
                    t.id,
                    t.medicine_name,
                    t.batch_number,
                    t.previous_quantity,
                    t.updated_quantity,
                    t.quantity_difference,
                    t.update_type,
                    t.updated_by_name,
                    t.created_at,
                    t.reason,
                    t.related_request_id || '',
                    t.related_transfer_id || '',
                  ])
                )
              }
              className={secondaryBtnClass}
            >
              <Download className="w-4 h-4" />
              Export History CSV
            </button>
            {!historyOnly && (
              <button
                type="button"
                onClick={() => {
                  setParsedRows([]);
                  setImportFileName('');
                  setImportResult(null);
                  setImportOpen(true);
                }}
                className={primaryBtnClass}
              >
                <FileSpreadsheet className="w-4 h-4" />
                CSV / Excel Upload
              </button>
            )}
          </div>
        }
      />

      {/* Stock Updates Dashboard KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <StatCard label="Total Updates" value={transactions.length} />
        <StatCard label="Stock Additions" value={stats.additions} tone="mint" />
        <StatCard label="Stock Reductions" value={stats.reductions} tone="blue" />
        <StatCard label="Corrections" value={stats.corrections} />
        <StatCard
          label="Low/Critical Alerts"
          value={stats.lowAlerts.length}
          tone={stats.lowAlerts.length > 0 ? 'critical' : 'mint'}
        />
        <StatCard
          label="Expiry Alerts"
          value={stats.expiryAlerts.length}
          tone={stats.expiryAlerts.length > 0 ? 'warning' : 'mint'}
        />
      </div>

      {!historyOnly && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Stock Update Form */}
          <SurfaceCard className="lg:col-span-7">
            <div className="flex items-center gap-2 mb-4">
              <RefreshCw className="w-4 h-4 text-[#1E6B57]" />
              <h2 className="text-base font-semibold text-[#253449]">Record Stock Update</h2>
            </div>

            {loading ? (
              <LoadingBlock rows={4} />
            ) : inventory.length === 0 ? (
              <EmptyState title="No Inventory Batches" description="Add a medicine batch first to record stock updates." />
            ) : (
              <form onSubmit={handleSaveStockUpdate} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Select Medicine & Batch *</label>
                    <select
                      required
                      value={selectedInvId}
                      onChange={(e) => {
                        const found = inventory.find((i) => i.id === e.target.value);
                        if (found) selectItem(found);
                      }}
                      className={inputClass}
                    >
                      {inventory.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.medicine_name} — {i.batch_number} ({i.available_quantity} {i.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Update Type *</label>
                    <select
                      value={updateType}
                      onChange={(e) => setUpdateType(e.target.value as StockUpdateType)}
                      className={inputClass}
                    >
                      {UPDATE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedInv && (
                  <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs">
                    <div>
                      <span className="text-[#718096] block">Category</span>
                      <span className="font-medium text-[#253449]">{selectedInv.category}</span>
                    </div>
                    <div>
                      <span className="text-[#718096] block">Previous Quantity</span>
                      <span className="font-mono font-semibold text-[#253449] tabular-nums">
                        {selectedInv.available_quantity} {selectedInv.unit}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#718096] block">Quantity Difference</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          qtyDiff > 0 ? 'text-[#166534]' : qtyDiff < 0 ? 'text-[#991B1B]' : 'text-[#718096]'
                        }`}
                      >
                        {qtyDiff >= 0 ? `+${qtyDiff}` : qtyDiff} {selectedInv.unit}
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Updated Quantity *</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={updatedQty}
                      onChange={(e) => setUpdatedQty(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Min Required</label>
                    <input
                      type="number"
                      min={0}
                      value={minReq}
                      onChange={(e) => setMinReq(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Batch Number</label>
                    <input
                      value={batchNumber}
                      onChange={(e) => setBatchNumber(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Expiry Date *</label>
                    <input
                      type="date"
                      required
                      value={expiryDate}
                      onChange={(e) => setExpiryDate(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">Manufacturer</label>
                    <input
                      value={manufacturer}
                      onChange={(e) => setManufacturer(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#253449] mb-1">
                      Supporting Document Ref (Optional)
                    </label>
                    <input
                      value={supportingDoc}
                      onChange={(e) => setSupportingDoc(e.target.value)}
                      placeholder="e.g. GRN-2026-884.pdf or Audit Slip #14"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#253449] mb-1">Reason for Update *</label>
                  <input
                    required
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. ICU ward dispensing reconciliation, supplier receipt, or damaged vial quarantine"
                    className={inputClass}
                  />
                </div>

                <div className="flex justify-end pt-1">
                  <button type="submit" disabled={submitting} className={primaryBtnClass}>
                    {submitting ? 'Recording Update...' : 'Save Stock Update'}
                  </button>
                </div>
              </form>
            )}
          </SurfaceCard>

          {/* Automated Stock Alerts Panel */}
          <SurfaceCard className="lg:col-span-5">
            <div className="flex items-center gap-2 mb-4">
              <AlertTriangle className="w-4 h-4 text-[#92400E]" />
              <h2 className="text-base font-semibold text-[#253449]">Automated Stock & Expiry Alerts</h2>
            </div>

            {stats.lowAlerts.length === 0 && stats.expiryAlerts.length === 0 ? (
              <EmptyState
                title="No Active Stock Alerts"
                description="All inventory batches are above safety reserves and well within expiry windows."
              />
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {stats.lowAlerts.map((item) => (
                  <div
                    key={`low-${item.id}`}
                    onClick={() => selectItem(item)}
                    className="p-3 rounded-xl border border-[#E7EDF2] hover:border-[#A8DCCB] cursor-pointer transition-colors bg-[#F7F9FC]/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#253449]">{item.medicine_name}</span>
                      <StatusTag status={item.stock_status} />
                    </div>
                    <div className="text-xs text-[#718096] font-mono tabular-nums mt-1">
                      Batch {item.batch_number} · {item.available_quantity} / {item.minimum_required} {item.unit} · Est.{' '}
                      {item.days_until_stockout}d left
                    </div>
                  </div>
                ))}

                {stats.expiryAlerts.map((item) => (
                  <div
                    key={`exp-${item.id}`}
                    onClick={() => selectItem(item)}
                    className="p-3 rounded-xl border border-[#E7EDF2] hover:border-[#A8DCCB] cursor-pointer transition-colors bg-[#FFF1D6]/35"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#253449]">{item.medicine_name}</span>
                      <StatusTag status={item.is_expired ? 'Expired' : 'Near Expiry'} />
                    </div>
                    <div className="text-xs text-[#718096] font-mono tabular-nums mt-1">
                      Batch {item.batch_number} · Expires {formatDate(item.expiry_date)} ({item.available_quantity}{' '}
                      {item.unit})
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* Stock Update History Table */}
      <SurfaceCard padding="p-0">
        <div className="p-5 border-b border-[#E7EDF2] space-y-3">
          <div>
            <h2 className="text-base font-semibold text-[#253449]">Stock Update History</h2>
            <p className="text-xs text-[#718096]">
              Filter by medicine, batch, update type, staff member, date, request ID, or transfer ID.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={histSearch}
                onChange={(e) => setHistSearch(e.target.value)}
                placeholder="Search medicine, batch, REQ/TRF ID..."
                className={`${inputClass} pl-9`}
              />
            </div>
            <select value={histType} onChange={(e) => setHistType(e.target.value)} className={inputClass}>
              <option value="All">All Update Types</option>
              {UPDATE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select value={histUser} onChange={(e) => setHistUser(e.target.value)} className={inputClass}>
              {uniqueUsers.map((u) => (
                <option key={u} value={u}>
                  {u === 'All' ? 'All Users' : u}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={histDate}
              onChange={(e) => setHistDate(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6">
            <LoadingBlock rows={5} />
          </div>
        ) : filteredTxns.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No Stock Transactions Match" description="Try clearing your filters or record a new update." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[11px] font-medium text-[#718096]">
                  <th className="py-3 pl-5 pr-3">Transaction ID</th>
                  <th className="py-3 px-3">Medicine & Batch</th>
                  <th className="py-3 px-3 text-right">Prev → Updated</th>
                  <th className="py-3 px-3 text-right">Diff</th>
                  <th className="py-3 px-3">Update Type</th>
                  <th className="py-3 px-3">Updated By</th>
                  <th className="py-3 px-3">Reason & Links</th>
                  <th className="py-3 pl-3 pr-5 text-right">Date & Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EDF2] text-xs">
                {filteredTxns.map((t) => (
                  <tr key={t.id} className="hover:bg-[#F7F9FC]/80">
                    <td className="py-3 pl-5 pr-3 font-mono text-[#718096] whitespace-nowrap">{t.id}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#253449] text-sm">{t.medicine_name}</div>
                      <div className="font-mono text-[#718096]">{t.batch_number}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#253449]">
                      {t.previous_quantity} → <strong>{t.updated_quantity}</strong>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                      <span className={t.quantity_difference >= 0 ? 'text-[#166534]' : 'text-[#991B1B]'}>
                        {t.quantity_difference >= 0 ? `+${t.quantity_difference}` : t.quantity_difference}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <StatusTag status={t.update_type} />
                    </td>
                    <td className="py-3 px-3 text-[#253449]">{t.updated_by_name}</td>
                    <td className="py-3 px-3 max-w-xs">
                      <div className="text-[#4A5568]">{t.reason}</div>
                      {(t.related_request_id || t.related_transfer_id || t.supporting_doc) && (
                        <div className="text-[11px] font-mono text-[#1D557A] mt-0.5">
                          {[t.related_request_id, t.related_transfer_id, t.supporting_doc].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-right text-[#718096] whitespace-nowrap">
                      {formatDateTime(t.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>

      {/* CSV / Excel Bulk Upload Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk Inventory Import (CSV / Excel)"
        subtitle="Preview and validate rows before importing. Existing inventory is never overwritten accidentally."
        maxWidth="max-w-4xl"
      >
        <div className="space-y-5">
          {/* Step 1: Download Sample & Choose Import Mode */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2]">
            <div>
              <div className="text-xs font-semibold text-[#253449]">1. Download Sample Template</div>
              <p className="text-xs text-[#718096] mt-0.5">
                Required columns: medicine_name, category, batch_number, manufacturer, available_quantity, minimum_required, expiry_date (YYYY-MM-DD), unit.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={() => downloadSampleTemplate('csv')} className={secondaryBtnClass}>
                <Download className="w-3.5 h-3.5" />
                Sample CSV
              </button>
              <button type="button" onClick={() => downloadSampleTemplate('xlsx')} className={softMintBtnClass}>
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Sample Excel
              </button>
            </div>
          </div>

          {/* Step 2: Import Mode & Upload */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-[#E7EDF2]">
              <div className="text-xs font-semibold text-[#253449] mb-2">2. Choose Safe Import Mode</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setImportMode('add_new')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    importMode === 'add_new'
                      ? 'bg-[#EAF7F1] text-[#1E6B57] border-[#A8DCCB]'
                      : 'bg-white text-[#718096] border-[#E7EDF2]'
                  }`}
                >
                  Add New Only (Skip Duplicates)
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('update_existing')}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    importMode === 'update_existing'
                      ? 'bg-[#EDF5FC] text-[#1D557A] border-[#C9E5F5]'
                      : 'bg-white text-[#718096] border-[#E7EDF2]'
                  }`}
                >
                  Add New & Update Existing Batches
                </button>
              </div>
            </div>

            <label className="p-4 rounded-xl border border-dashed border-[#A8DCCB] bg-[#EAF7F1]/35 hover:bg-[#EAF7F1]/60 cursor-pointer flex flex-col items-center justify-center text-center transition-colors">
              <Upload className="w-5 h-5 text-[#1E6B57] mb-1" />
              <span className="text-xs font-semibold text-[#253449]">
                {importFileName ? `Selected: ${importFileName}` : 'Upload CSV or Excel (.xlsx, .xls)'}
              </span>
              <span className="text-[11px] text-[#718096] mt-0.5">Click to browse and preview rows</span>
              <input type="file" accept=".csv,.xlsx,.xls" className="hidden" onChange={handleFileUpload} />
            </label>
          </div>

          {/* Step 3: Preview & Validation Table */}
          {parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#253449]">
                  Preview ({parsedRows.length} rows · {parsedRows.filter((r) => r.errors.length === 0).length} valid ·{' '}
                  {parsedRows.filter((r) => r.errors.length > 0).length} with issues)
                </span>
              </div>
              <div className="max-h-60 overflow-auto border border-[#E7EDF2] rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F7F9FC] sticky top-0 border-b border-[#E7EDF2] text-[#718096]">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Medicine</th>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3 text-right">Qty / Min</th>
                      <th className="py-2 px-3">Expiry</th>
                      <th className="py-2 px-3">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7EDF2]">
                    {parsedRows.map((r) => (
                      <tr key={r.rowIndex} className={r.errors.length > 0 ? 'bg-[#FCE5E5]/30' : ''}>
                        <td className="py-2 px-3 font-mono text-[#718096]">{r.rowIndex}</td>
                        <td className="py-2 px-3 font-medium text-[#253449]">{r.medicine_name || '—'}</td>
                        <td className="py-2 px-3 font-mono">{r.batch_number || '—'}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {r.available_quantity} / {r.minimum_required}
                        </td>
                        <td className="py-2 px-3 font-mono">{r.expiry_date || '—'}</td>
                        <td className="py-2 px-3">
                          {r.errors.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-[#166534] font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#991B1B]">
                              <XCircle className="w-3.5 h-3.5 shrink-0" /> {r.errors.join('; ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Import Result Summary */}
          {importResult && (
            <div className="p-4 rounded-xl bg-[#EAF7F1] border border-[#A8DCCB] space-y-2 text-xs">
              <div className="font-semibold text-[#166534]">
                Import Complete — {importResult.summary.addedCount} added · {importResult.summary.updatedCount} updated ·{' '}
                {importResult.summary.errorCount} skipped/rejected
              </div>
              {importResult.errors?.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-[#A8DCCB]/50">
                  <div className="font-semibold text-[#991B1B]">Error Report:</div>
                  {importResult.errors.map((err: any, i: number) => (
                    <div key={i} className="text-[#991B1B]">
                      Row {err.rowIndex} ({err.medicine} / {err.batch}): {err.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E7EDF2]">
            <button type="button" onClick={() => setImportOpen(false)} className={secondaryBtnClass}>
              Close
            </button>
            <button
              type="button"
              disabled={importing || parsedRows.length === 0}
              onClick={handleConfirmImport}
              className={primaryBtnClass}
            >
              {importing ? 'Importing...' : `Confirm Import (${parsedRows.length} rows)`}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
