import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, downloadCsv, formatDate } from '../lib/api';
import {
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusTag,
  SurfaceCard,
  primaryBtnClass,
} from '../components/ui';

export function ReportsPage() {
  const { syncVersion, notify } = useAuth();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest(`/reports?days=${days}`);
      setData(res);
    } catch (err: any) {
      notify(err.message || 'Unable to load reports.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [days, syncVersion]);

  const exportReportCsv = () => {
    if (!data) return;
    downloadCsv(
      `medtrust_report_${days}d.csv`,
      ['Medicine', 'Hospital', 'Batch', 'Available', 'Min Required', 'Expiry Date', 'Status', 'Stockout Risk'],
      [...data.lowStockItems, ...data.nearExpiryItems].map((i: any) => [
        i.medicine_name,
        i.hospital_name,
        i.batch_number,
        i.available_quantity,
        i.minimum_required,
        i.expiry_date,
        i.stock_status,
        i.risk_level,
      ])
    );
    notify('CSV report downloaded.');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Stockout Analytics"
        subtitle="Inventory health, stock movement trends, request acceptance rates, transfer activity, and redistribution metrics."
        action={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-white border border-[#E7EDF2] rounded-lg">
              {[7, 30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                    days === d ? 'bg-[#EAF7F1] text-[#1E6B57]' : 'text-[#718096] hover:text-[#253449]'
                  }`}
                >
                  {d === 365 ? '1 Year' : `${d}d`}
                </button>
              ))}
            </div>
            {data?.canExport && (
              <button type="button" onClick={exportReportCsv} className={primaryBtnClass}>
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            )}
          </div>
        }
      />

      {loading || !data ? (
        <SurfaceCard>
          <LoadingBlock rows={6} />
        </SurfaceCard>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard
              label="Total Inventory Units"
              value={data.inventoryOverview.totalUnits.toLocaleString()}
              hint={`${data.inventoryOverview.totalBatches} tracked batches`}
            />
            <StatCard
              label="Requests Accepted / Rejected"
              value={`${data.requestSummary.accepted} / ${data.requestSummary.rejected}`}
              hint={`${data.requestSummary.total} total requests in window`}
              tone="blue"
            />
            <StatCard
              label="Completed Transfers"
              value={data.transferSummary.delivered}
              hint={`${data.transferSummary.totalUnitsMoved} units redistributed`}
              tone="mint"
            />
            <StatCard
              label="Low Stock & Near Expiry"
              value={`${data.inventoryOverview.lowStockCount} / ${data.inventoryOverview.nearExpiryCount}`}
              hint="Active stockout & wastage risks"
              tone={data.inventoryOverview.lowStockCount > 0 ? 'warning' : 'mint'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SurfaceCard>
              <h2 className="text-base font-semibold text-[#253449] mb-1">Inventory Status Breakdown</h2>
              <p className="text-xs text-[#718096] mb-4">Batch counts by health classification</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.statusBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#718096' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718096' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E7EDF2',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" name="Batches" fill="#1E6B57" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SurfaceCard>

            <SurfaceCard>
              <h2 className="text-base font-semibold text-[#253449] mb-1">Stock Additions vs Reductions</h2>
              <p className="text-xs text-[#718096] mb-4">Units added and dispensed/dispatched over selected period</p>
              {data.stockTrend.length === 0 ? (
                <EmptyState title="No Transactions in Period" description="Try expanding the date range." />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.stockTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#718096' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#718096' }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#FFFFFF',
                          borderColor: '#E7EDF2',
                          borderRadius: '10px',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="added" name="Units Added" fill="#A8DCCB" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="reduced" name="Units Reduced" fill="#7FB7D8" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </SurfaceCard>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <SurfaceCard>
              <h2 className="text-base font-semibold text-[#253449] mb-1">Hospital Network Participation</h2>
              <p className="text-xs text-[#718096] mb-4">Redistribution transfers sent and received per verified facility</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E7EDF2] text-[#718096]">
                      <th className="py-2 pr-3">Hospital</th>
                      <th className="py-2 px-3 text-right">Sent</th>
                      <th className="py-2 px-3 text-right">Received</th>
                      <th className="py-2 pl-3 text-right">Units Shared</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7EDF2]">
                    {data.hospitalParticipation.map((hp: any) => (
                      <tr key={hp.hospital_name}>
                        <td className="py-2.5 pr-3 font-medium text-[#253449]">{hp.hospital_name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{hp.sentTransfers}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{hp.receivedTransfers}</td>
                        <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-semibold text-[#166534]">
                          {hp.unitsShared}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SurfaceCard>

            <SurfaceCard>
              <h2 className="text-base font-semibold text-[#253449] mb-1">Stockout Risk Overview</h2>
              <p className="text-xs text-[#718096] mb-4">
                Prototype risk buckets calculated from simulated daily consumption and lead time
              </p>
              <div className="space-y-3">
                {data.riskOverview.map((r: any) => (
                  <div key={r.risk} className="flex items-center justify-between py-2 border-b border-[#E7EDF2] last:border-b-0">
                    <StatusTag status={r.risk} />
                    <span className="font-mono tabular-nums text-sm font-semibold text-[#253449]">
                      {r.count} batch{r.count === 1 ? '' : 'es'}
                    </span>
                  </div>
                ))}
              </div>
            </SurfaceCard>
          </div>

          {/* Low Stock & Near Expiry Tables */}
          <SurfaceCard>
            <h2 className="text-base font-semibold text-[#253449] mb-3">
              Low-Stock & Near-Expiry Action Report ({data.lowStockItems.length + data.nearExpiryItems.length} records)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E7EDF2] text-[#718096]">
                    <th className="py-2 pr-3">Medicine</th>
                    <th className="py-2 px-3">Hospital</th>
                    <th className="py-2 px-3">Batch</th>
                    <th className="py-2 px-3 text-right">Available / Min</th>
                    <th className="py-2 px-3">Expiry</th>
                    <th className="py-2 pl-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EDF2]">
                  {[...data.lowStockItems, ...data.nearExpiryItems].map((i: any, idx: number) => (
                    <tr key={`${i.id}-${idx}`}>
                      <td className="py-2.5 pr-3 font-medium text-[#253449]">{i.medicine_name}</td>
                      <td className="py-2.5 px-3 text-[#4A5568]">{i.hospital_name}</td>
                      <td className="py-2.5 px-3 font-mono text-[#718096]">{i.batch_number}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {i.available_quantity} / {i.minimum_required} {i.unit}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{formatDate(i.expiry_date)}</td>
                      <td className="py-2.5 pl-3 text-right">
                        <StatusTag status={i.is_expired ? 'Expired' : i.is_near_expiry ? 'Near Expiry' : i.stock_status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SurfaceCard>
        </>
      )}
    </div>
  );
}
