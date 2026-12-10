import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  BrainCircuit,
  TrendingDown,
  TrendingUp,
  Minus,
  AlertTriangle,
  ShieldCheck,
  ArrowRightLeft,
  MessageSquare,
  History,
  RefreshCw,
  Plus,
  Send,
  Trash2,
  Download,
  ChevronLeft,
  ChevronRight,
  Info,
  Clock,
  MapPin,
  CheckCircle2,
  Database,
  FileSpreadsheet,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  Legend,
  LineChart,
  Line,
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import {
  PageHeader,
  SurfaceCard,
  StatCard,
  Modal,
  EmptyState,
  LoadingBlock,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
  inputClass,
} from '../components/ui';
import { apiRequest, formatDate, formatDateTime, downloadCsv } from '../lib/api';
import type {
  AiRiskLevel,
  StockoutPrediction,
  SurplusAnalysisItem,
  HospitalMatchRecommendation,
  HospitalMatchCandidate,
  AiConversationMessage,
  AiInsightHistoryItem,
} from '../types';

type TabKey = 'predictions' | 'surplus' | 'matching' | 'assistant' | 'history';

function RiskBadge({ risk }: { risk: AiRiskLevel }) {
  const styles: Record<AiRiskLevel, string> = {
    LOW: 'bg-[#DDF3E6] text-[#166534] border-[#B7E4C7]',
    MEDIUM: 'bg-[#FFF1D6] text-[#92400E] border-[#FDE68A]',
    HIGH: 'bg-[#FFEDD5] text-[#C2410C] border-[#FDBA74]',
    CRITICAL: 'bg-[#FCE5E5] text-[#991B1B] border-[#FECACA]',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${styles[risk]}`}
    >
      {risk}
    </span>
  );
}

function TrendIndicator({
  trend,
  slope,
}: {
  trend: StockoutPrediction['consumption_trend'];
  slope: number | null;
}) {
  if (trend === 'Insufficient Data') {
    return <span className="text-xs text-[#718096]">Insufficient data</span>;
  }
  if (trend === 'Rising') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#C2410C]">
        <TrendingUp className="w-3.5 h-3.5" />
        Rising ({slope != null ? `+${slope}/d` : ''})
      </span>
    );
  }
  if (trend === 'Declining') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1E6B57]">
        <TrendingDown className="w-3.5 h-3.5" />
        Declining ({slope != null ? `${slope}/d` : ''})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1D557A]">
      <Minus className="w-3.5 h-3.5" />
      Stable
    </span>
  );
}

export function AiIntelligencePage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, notify, syncVersion } = useAuth();
  const [activeTab, setActiveTab] = useState<TabKey>('predictions');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [selectedHospital, setSelectedHospital] = useState<string>('all');
  const [selectedMedicine, setSelectedMedicine] = useState<string>('all');
  const [selectedRisk, setSelectedRisk] = useState<string>('all');
  const [lookbackDays, setLookbackDays] = useState<number>(30);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [nearExpiryOnly, setNearExpiryOnly] = useState<boolean>(false);

  // Meta & Overview Data
  const [meta, setMeta] = useState<{
    hospitals: { id: string; name: string; city: string; verification_status: string }[];
    medicines: { id: string; name: string; category: string; unit: string }[];
    geminiConfigured: boolean;
    geminiModel: string;
    hasSampleConsumptionData: boolean;
    sampleRecordsCount: number;
    realConsumptionRecordsCount: number;
  } | null>(null);

  const [overview, setOverview] = useState<{
    kpis: {
      totalMedicinesAnalysed: number;
      highRiskCount: number;
      criticalAlertsCount: number;
      potentialSurplusCount: number;
      redistributionOpportunitiesCount: number;
      insufficientHistoryCount: number;
      sampleBackedCount: number;
    };
    charts: {
      riskDistribution: { risk: string; label: string; count: number; color: string }[];
      consumptionTrend: { date: string; consumed: number; includesSample: boolean }[];
      demandForecasts: {
        label: string;
        medicine_name: string;
        hospital_name: string;
        current_stock: number;
        projected_7d_demand: number;
        projected_14d_demand: number;
      }[];
      surplusDistribution: {
        label: string;
        medicine_name: string;
        hospital_name: string;
        potential_surplus: number;
        confirmed_transferable: number;
        safety_stock: number;
        is_near_expiry: boolean;
      }[];
    };
    lastUpdatedAt: string;
  } | null>(null);

  // Module A: Paginated Predictions
  const [predictions, setPredictions] = useState<StockoutPrediction[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });

  // Module B: Surplus
  const [surplusItems, setSurplusItems] = useState<SurplusAnalysisItem[]>([]);

  // Module C: Matching
  const [matchingItems, setMatchingItems] = useState<HospitalMatchRecommendation[]>([]);

  // Insights History
  const [insightsHistory, setInsightsHistory] = useState<AiInsightHistoryItem[]>([]);

  // Module D: Gemini AI Assistant
  const [messages, setMessages] = useState<AiConversationMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Modals
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<{
    prediction: StockoutPrediction;
    dailyHistory: { date: string; quantity_consumed: number; sources: string[] }[];
    projectedTrajectory: { day: string; projectedStock: number }[];
  } | null>(null);

  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logForm, setLogForm] = useState({
    hospital_id: user?.hospital_id || '',
    medicine_id: '',
    record_date: new Date().toISOString().slice(0, 10),
    quantity_consumed: '',
    notes: '',
  });
  const [logSubmitting, setLogSubmitting] = useState(false);

  const [sampleLoading, setSampleLoading] = useState(false);

  const [transferModal, setTransferModal] = useState<{
    match: HospitalMatchRecommendation;
    candidate: HospitalMatchCandidate;
    qty: string;
    reason: string;
    urgency: 'Routine' | 'High' | 'Critical';
  } | null>(null);
  const [transferSubmitting, setTransferSubmitting] = useState(false);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);

      try {
        const qsBase = new URLSearchParams();
        if (selectedHospital !== 'all') qsBase.set('hospital_id', selectedHospital);
        if (selectedMedicine !== 'all') qsBase.set('medicine_id', selectedMedicine);
        qsBase.set('days', String(lookbackDays));

        const qsPred = new URLSearchParams(qsBase);
        if (selectedRisk !== 'all') qsPred.set('risk_level', selectedRisk);
        if (searchQuery.trim()) qsPred.set('search', searchQuery.trim());
        qsPred.set('page', String(page));
        qsPred.set('pageSize', '10');

        const qsSurplus = new URLSearchParams();
        if (selectedMedicine !== 'all') qsSurplus.set('medicine_id', selectedMedicine);
        if (user?.role === 'admin' && selectedHospital !== 'all') qsSurplus.set('hospital_id', selectedHospital);
        if (nearExpiryOnly) qsSurplus.set('near_expiry_only', 'true');

        const qsMatch = new URLSearchParams();
        if (selectedHospital !== 'all') qsMatch.set('hospital_id', selectedHospital);
        if (selectedMedicine !== 'all') qsMatch.set('medicine_id', selectedMedicine);

        const [metaRes, ovRes, predRes, surpRes, matchRes, histRes, chatRes] = await Promise.all([
          apiRequest('/ai/meta'),
          apiRequest(`/ai/overview?${qsBase.toString()}`),
          apiRequest(`/ai/predictions?${qsPred.toString()}`),
          apiRequest(`/ai/surplus?${qsSurplus.toString()}`),
          apiRequest(`/ai/matching?${qsMatch.toString()}`),
          apiRequest('/ai/insights-history'),
          apiRequest('/ai/assistant/history'),
        ]);

        setMeta(metaRes);
        setOverview(ovRes);
        setPredictions(predRes.items || []);
        setPagination(predRes.pagination || { page: 1, pageSize: 10, total: 0, totalPages: 1 });
        setSurplusItems(surpRes.items || []);
        setMatchingItems(matchRes.items || []);
        setInsightsHistory(histRes.items || []);
        setMessages(chatRes.messages || []);

        if (!logForm.medicine_id && metaRes.medicines?.length > 0) {
          setLogForm((prev) => ({
            ...prev,
            hospital_id: prev.hospital_id || metaRes.hospitals?.[0]?.id || '',
            medicine_id: metaRes.medicines[0].id,
          }));
        }
      } catch (err: any) {
        notify(err.message || 'Failed to load AI Intelligence data.', 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedHospital, selectedMedicine, selectedRisk, lookbackDays, searchQuery, page, nearExpiryOnly, user?.role]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (syncVersion > 0) {
      loadAll(true);
    }
  }, [syncVersion]);

  useEffect(() => {
    if (activeTab === 'assistant') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeTab]);

  const openForecastDetail = async (pred: StockoutPrediction) => {
    setDetailModalOpen(true);
    setDetailLoading(true);
    setDetailData(null);
    try {
      const res = await apiRequest(
        `/ai/forecasts/${encodeURIComponent(pred.medicine_id)}?hospital_id=${encodeURIComponent(pred.hospital_id)}&days=${lookbackDays}`
      );
      setDetailData(res);
    } catch (err: any) {
      notify(err.message || 'Could not load detailed medicine forecast.', 'error');
      setDetailModalOpen(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleLogConsumption = async (e: React.FormEvent) => {
    e.preventDefault();
    setLogSubmitting(true);
    try {
      const res = await apiRequest('/ai/consumption', {
        method: 'POST',
        body: {
          hospital_id: user?.role === 'admin' ? logForm.hospital_id : user?.hospital_id,
          medicine_id: logForm.medicine_id,
          record_date: logForm.record_date,
          quantity_consumed: Number(logForm.quantity_consumed),
          notes: logForm.notes,
        },
      });
      notify(res.message || 'Daily consumption recorded.', 'success');
      setLogModalOpen(false);
      setLogForm((prev) => ({ ...prev, quantity_consumed: '', notes: '' }));
      loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Could not log consumption.', 'error');
    } finally {
      setLogSubmitting(false);
    }
  };

  const handleLoadSampleHistory = async () => {
    setSampleLoading(true);
    try {
      const res = await apiRequest('/ai/consumption/load-sample', { method: 'POST' });
      notify(
        `Loaded ${res.insertedCount} clearly labelled sample test records across ${res.seriesCount} medicine series.`,
        'info'
      );
      loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Could not load sample consumption test history.', 'error');
    } finally {
      setSampleLoading(false);
    }
  };

  const handleSaveSnapshot = async () => {
    try {
      await apiRequest('/ai/insights-history/snapshot', { method: 'POST' });
      notify('AI analysis snapshot saved to Insights History.', 'success');
      loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Failed to save snapshot.', 'error');
    }
  };

  const handleInitiateTransferRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferModal) return;
    setTransferSubmitting(true);
    try {
      const qtyNum = Math.floor(Number(transferModal.qty));
      await apiRequest('/requests', {
        method: 'POST',
        body: {
          supplier_hospital_id: transferModal.candidate.supplier_hospital_id,
          medicine_id: transferModal.match.medicine_id,
          inventory_id: transferModal.candidate.source_inventory_id,
          requested_quantity: qtyNum,
          urgency: transferModal.urgency,
          reason: transferModal.reason.trim(),
        },
      });
      notify(
        `Transfer request submitted for ${qtyNum} ${transferModal.match.unit} of ${transferModal.match.medicine_name} from ${transferModal.candidate.supplier_hospital_name}. Awaiting supplier approval.`,
        'success'
      );
      setTransferModal(null);
      loadAll(true);
    } catch (err: any) {
      notify(err.message || 'Could not submit medicine request.', 'error');
    } finally {
      setTransferSubmitting(false);
    }
  };

  const handleSendChat = async (promptOverride?: string) => {
    const text = (promptOverride ?? chatInput).trim();
    if (!text || chatSending) return;
    setChatSending(true);
    setChatError(null);
    if (!promptOverride) setChatInput('');

    const optimisticUser: AiConversationMessage = {
      id: `temp-${Date.now()}`,
      role: 'user',
      message: text,
      grounding: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await apiRequest('/ai/assistant/chat', {
        method: 'POST',
        body: { message: text },
      });
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        res.userMessage,
        res.assistantMessage,
      ]);
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setChatError(err.message || 'MedTrust AI Assistant could not answer right now.');
    } finally {
      setChatSending(false);
    }
  };

  const handleClearChat = async () => {
    try {
      await apiRequest('/ai/assistant/history', { method: 'DELETE' });
      setMessages([]);
      setChatError(null);
      notify('Assistant conversation cleared.', 'info');
    } catch (err: any) {
      notify(err.message || 'Failed to clear conversation.', 'error');
    }
  };

  const handleExportPredictionsCsv = () => {
    downloadCsv(
      `medtrust-ai-stockout-predictions-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Medicine',
        'Hospital',
        'Usable Stock',
        'Expired Stock',
        'Min Required',
        'Net Projected Stock',
        'Weighted Daily Consumption',
        'Estimated Days Remaining',
        'Estimated Stockout Date',
        'Risk Level',
        'Confidence',
        'Calculation Method',
        'Recommended Action',
      ],
      predictions.map((p) => [
        p.medicine_name,
        p.hospital_name,
        p.current_stock,
        p.expired_stock,
        p.minimum_required,
        p.net_projected_stock,
        p.weighted_daily_consumption ?? 'Insufficient data',
        p.estimated_days_remaining ?? 'Insufficient data',
        p.estimated_stockout_date ?? 'Insufficient data',
        p.risk_level,
        p.confidence,
        p.calculation_method,
        p.recommended_action,
      ])
    );
  };

  const quickPrompts =
    user?.role === 'admin'
      ? [
          'Which medicines across the hospital network are at CRITICAL or HIGH risk of stockout?',
          'Which verified hospitals currently have safely transferable surplus medicines and near-expiry stock?',
          'What are the top recommended hospital transfers right now and why?',
          'Which medicines lack sufficient historical consumption data for statistical forecasting?',
        ]
      : [
          'Which medicines at my hospital are at CRITICAL or HIGH risk of stockout?',
          'Which verified hospitals have surplus stock we can request right now?',
          'Summarize my hospital’s current inventory condition and urgent actions.',
          'Are any of our medicines expiring soon or eligible for safe surplus sharing?',
        ];

  const canLogConsumption =
    user?.role === 'hospital' ||
    user?.role === 'pharmacist' ||
    (user?.role === 'admin' && (user.is_primary_admin || user.permissions.includes('edit_inventory')));

  if (loading && !overview) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="MedTrust AI Intelligence"
          subtitle="Loading stockout forecasting, surplus detection, hospital matching, and Gemini assistant..."
        />
        <LoadingBlock rows={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="MedTrust AI Intelligence"
        subtitle="Evidence-based stockout forecasting, safety-protected surplus detection, multi-factor hospital matching, and Gemini inventory assistant."
        action={
          <>
            {canLogConsumption && (
              <button
                type="button"
                onClick={() => setLogModalOpen(true)}
                className={softMintBtnClass}
              >
                <Plus className="w-4 h-4" />
                Log Daily Consumption
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveSnapshot}
              className={secondaryBtnClass}
            >
              <History className="w-4 h-4" />
              Save Snapshot
            </button>
            <button
              type="button"
              onClick={() => loadAll(true)}
              disabled={refreshing}
              className={primaryBtnClass}
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </>
        }
      />

      {/* Transparent Data Quality & Sample History Banner */}
      {meta && overview && (
        <div className="bg-white rounded-xl border border-[#E7EDF2] px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-[#4A5568]">
            <Database className="w-4 h-4 text-[#1E6B57] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-[#253449]">Forecast Data Transparency: </span>
              <span>
                {overview.kpis.totalMedicinesAnalysed - overview.kpis.insufficientHistoryCount} of{' '}
                {overview.kpis.totalMedicinesAnalysed} analysed medicine records have ≥3 days of daily consumption
                history for statistical forecasting.{' '}
                {overview.kpis.insufficientHistoryCount > 0 && (
                  <span className="text-[#92400E] font-medium">
                    {overview.kpis.insufficientHistoryCount} item(s) have insufficient historical data and use deterministic threshold checks instead of fabricated numbers.
                  </span>
                )}
              </span>
              {meta.hasSampleConsumptionData && (
                <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded bg-[#EDF5FC] text-[#1D557A] font-medium">
                  Includes {meta.sampleRecordsCount} clearly labelled sample test entries
                </span>
              )}
            </div>
          </div>

          {canLogConsumption && !meta.hasSampleConsumptionData && (
            <button
              type="button"
              onClick={handleLoadSampleHistory}
              disabled={sampleLoading}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-[#EDF5FC] text-[#1D557A] border border-[#C9E5F5] hover:bg-[#DDEEFB] transition-colors shrink-0"
            >
              {sampleLoading ? 'Loading sample series...' : 'Load Clearly Labelled Sample Test History'}
            </button>
          )}
        </div>
      )}

      {/* Top 5 Summary KPI Cards */}
      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard
            label="Medicines Analysed"
            value={overview.kpis.totalMedicinesAnalysed}
            hint={`${overview.kpis.insufficientHistoryCount} awaiting ≥3d history`}
            tone="neutral"
            onClick={() => setActiveTab('predictions')}
          />
          <StatCard
            label="High Risk Medicines"
            value={overview.kpis.highRiskCount}
            hint="Below lead-time buffer or min stock"
            tone={overview.kpis.highRiskCount > 0 ? 'warning' : 'mint'}
            onClick={() => {
              setSelectedRisk('HIGH');
              setPage(1);
              setActiveTab('predictions');
            }}
          />
          <StatCard
            label="Critical Alerts"
            value={overview.kpis.criticalAlertsCount}
            hint="Immediate stockout exposure"
            tone={overview.kpis.criticalAlertsCount > 0 ? 'critical' : 'mint'}
            onClick={() => {
              setSelectedRisk('CRITICAL');
              setPage(1);
              setActiveTab('predictions');
            }}
          />
          <StatCard
            label="Potential Surplus"
            value={overview.kpis.potentialSurplusCount}
            hint="Non-expired, safety stock protected"
            tone="mint"
            onClick={() => setActiveTab('surplus')}
          />
          <StatCard
            label="Redistribution Matches"
            value={overview.kpis.redistributionOpportunitiesCount}
            hint="Ranked pairs (human approval)"
            tone="blue"
            onClick={() => setActiveTab('matching')}
          />
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="flex items-center gap-1.5 border-b border-[#E7EDF2] overflow-x-auto pb-px">
        {[
          { key: 'predictions' as TabKey, label: 'Stockout Prediction & Charts', icon: BrainCircuit },
          { key: 'surplus' as TabKey, label: `Surplus Detection (${surplusItems.length})`, icon: ShieldCheck },
          { key: 'matching' as TabKey, label: `Hospital Matching (${matchingItems.length})`, icon: ArrowRightLeft },
          { key: 'assistant' as TabKey, label: 'MedTrust AI Assistant', icon: MessageSquare },
          { key: 'history' as TabKey, label: `Insights History (${insightsHistory.length})`, icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#1E6B57] text-[#1E6B57] bg-[#EAF7F1]/40 rounded-t-lg'
                  : 'border-transparent text-[#718096] hover:text-[#253449] hover:bg-[#F7F9FC] rounded-t-lg'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: MODULE A — STOCKOUT PREDICTIONS & CHARTS */}
      {activeTab === 'predictions' && (
        <div className="space-y-6">
          {/* Filter Bar */}
          <SurfaceCard padding="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#718096] mb-1">Search Medicine / Hospital</label>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="e.g., Epinephrine, Insulin..."
                  className={inputClass}
                />
              </div>

              {user?.role === 'admin' && meta && (
                <div>
                  <label className="block text-xs font-medium text-[#718096] mb-1">Hospital</label>
                  <select
                    value={selectedHospital}
                    onChange={(e) => {
                      setSelectedHospital(e.target.value);
                      setPage(1);
                    }}
                    className={inputClass}
                  >
                    <option value="all">All Hospitals</option>
                    {meta.hospitals.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#718096] mb-1">Medicine</label>
                <select
                  value={selectedMedicine}
                  onChange={(e) => {
                    setSelectedMedicine(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                >
                  <option value="all">All Medicines</option>
                  {meta?.medicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#718096] mb-1">Risk Level</label>
                <select
                  value={selectedRisk}
                  onChange={(e) => {
                    setSelectedRisk(e.target.value);
                    setPage(1);
                  }}
                  className={inputClass}
                >
                  <option value="all">All Risk Levels</option>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#718096] mb-1">Lookback Window</label>
                <select
                  value={lookbackDays}
                  onChange={(e) => {
                    setLookbackDays(Number(e.target.value));
                    setPage(1);
                  }}
                  className={inputClass}
                >
                  <option value={7}>Last 7 Days</option>
                  <option value={30}>Last 30 Days</option>
                  <option value={60}>Last 60 Days</option>
                  <option value={90}>Last 90 Days</option>
                </select>
              </div>
            </div>
          </SurfaceCard>

          {/* 4 Genuine Data-Driven Charts */}
          {overview && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Chart 1: Consumption Trends */}
              <SurfaceCard>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#253449]">Medicine Consumption Trends</h3>
                    <p className="text-xs text-[#718096]">
                      Recorded daily dispensing & transfer outflow ({lookbackDays}-day window)
                    </p>
                  </div>
                </div>
                {overview.charts.consumptionTrend.length > 0 ? (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overview.charts.consumptionTrend}>
                        <defs>
                          <linearGradient id="medtrustConsumeFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#1E6B57" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#1E6B57" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#718096' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#718096' }} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 10,
                            border: '1px solid #E7EDF2',
                            fontSize: 12,
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="consumed"
                          name="Units Consumed"
                          stroke="#1E6B57"
                          strokeWidth={2}
                          fill="url(#medtrustConsumeFill)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <EmptyState
                    title="No daily consumption time-series yet"
                    description="Log daily dispensing records or load clearly labelled sample test history to visualize consumption trends."
                  />
                )}
              </SurfaceCard>

              {/* Chart 2: Stockout Risk Distribution */}
              <SurfaceCard>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#253449]">Stockout Risk Distribution</h3>
                    <p className="text-xs text-[#718096]">
                      Current medicine counts by risk category across authorized scope
                    </p>
                  </div>
                </div>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.charts.riskDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                      <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#253449' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#718096' }} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: 10,
                          border: '1px solid #E7EDF2',
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="count" name="Medicines" radius={[6, 6, 0, 0]} maxBarSize={52}>
                        {overview.charts.riskDistribution.map((entry) => (
                          <Cell key={entry.risk} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </SurfaceCard>

              {/* Chart 3: Demand Forecasts (7d & 14d vs Stock) */}
              <SurfaceCard>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#253449]">Demand Forecasts vs. Usable Stock</h3>
                    <p className="text-xs text-[#718096]">
                      Projected 7-day & 14-day demand for medicines with ≥3 recorded consumption days
                    </p>
                  </div>
                </div>
                {overview.charts.demandForecasts.length > 0 ? (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.demandForecasts}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#718096' }} interval={0} angle={-15} textAnchor="end" height={45} />
                        <YAxis tick={{ fontSize: 11, fill: '#718096' }} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 10,
                            border: '1px solid #E7EDF2',
                            fontSize: 12,
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar dataKey="current_stock" name="Usable Stock" fill="#1E6B57" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="projected_7d_demand" name="7-Day Forecast" fill="#5BA4CF" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="projected_14d_demand" name="14-Day Forecast" fill="#D97706" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <EmptyState
                    title="Insufficient historical data for demand forecast chart"
                    description="At least 3 days of daily consumption per medicine are required before rendering statistical 7-day and 14-day demand bars."
                  />
                )}
              </SurfaceCard>

              {/* Chart 4: Surplus Stock Distribution */}
              <SurfaceCard>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#253449]">Surplus & Transferable Distribution</h3>
                    <p className="text-xs text-[#718096]">
                      Potential surplus vs. confirmed safely transferable stock across verified hospitals
                    </p>
                  </div>
                </div>
                {overview.charts.surplusDistribution.length > 0 ? (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.charts.surplusDistribution}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#718096' }} interval={0} angle={-15} textAnchor="end" height={45} />
                        <YAxis tick={{ fontSize: 11, fill: '#718096' }} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 10,
                            border: '1px solid #E7EDF2',
                            fontSize: 12,
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar dataKey="potential_surplus" name="Potential Surplus" fill="#A8DCCB" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="confirmed_transferable" name="Confirmed Transferable" fill="#1E6B57" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <EmptyState
                    title="No transferable surplus identified"
                    description="All verified hospital stocks are currently within safety stock thresholds."
                  />
                )}
              </SurfaceCard>
            </div>
          )}

          {/* Paginated Medicine Prediction Table */}
          <SurfaceCard padding="p-0" className="overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E7EDF2] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#253449]">Medicine Stockout Risk Forecasts</h3>
                <p className="text-xs text-[#718096]">
                  Showing {predictions.length} of {pagination.total} records — click any row to inspect calculation math, trend curve, and recommended action.
                </p>
              </div>
              <button type="button" onClick={handleExportPredictionsCsv} className={secondaryBtnClass}>
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            </div>

            {predictions.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="No predictions match your filters"
                  description="Try clearing your search query or risk filter to inspect all medicines."
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F9FC] border-b border-[#E7EDF2] text-[11px] font-semibold uppercase tracking-wider text-[#718096]">
                        <th className="py-3 px-4">Medicine</th>
                        <th className="py-3 px-4">Hospital</th>
                        <th className="py-3 px-4 text-right">Current Stock</th>
                        <th className="py-3 px-4 text-right">Est. Days Remaining</th>
                        <th className="py-3 px-4">Trend & Method</th>
                        <th className="py-3 px-4">Risk Level</th>
                        <th className="py-3 px-4 text-right">Inspection</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E7EDF2] text-sm">
                      {predictions.map((p) => (
                        <tr
                          key={p.key}
                          onClick={() => openForecastDetail(p)}
                          className="hover:bg-[#F7F9FC]/80 cursor-pointer transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#253449]">{p.medicine_name}</div>
                            <div className="text-xs text-[#718096]">
                              {p.category} · Min reserve {p.minimum_required} {p.unit}
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-[#253449]">{p.hospital_name}</div>
                            <div className="text-xs text-[#718096]">{p.hospital_city}</div>
                          </td>
                          <td className="py-3.5 px-4 text-right tabular-nums">
                            <div className="font-semibold text-[#253449]">
                              {p.current_stock} {p.unit}
                            </div>
                            <div className="text-[11px] text-[#718096]">
                              Net {p.net_projected_stock}
                              {p.expired_stock > 0 && (
                                <span className="text-[#991B1B] ml-1">({p.expired_stock} expired excl.)</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right tabular-nums">
                            {p.has_sufficient_history && p.estimated_days_remaining != null ? (
                              <div>
                                <div className="font-semibold text-[#253449]">
                                  {p.estimated_days_remaining} days
                                </div>
                                <div className="text-[11px] text-[#718096]">
                                  Est. {formatDate(p.estimated_stockout_date)}
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="text-xs font-medium text-[#92400E]">Insufficient data</div>
                                <div className="text-[11px] text-[#718096]">
                                  {p.historical_days_count}/3 days logged
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <TrendIndicator trend={p.consumption_trend} slope={p.trend_slope_per_day} />
                            <div className="text-[11px] text-[#718096] mt-0.5 truncate max-w-[220px]">
                              {p.uses_sample_data ? 'Sample test history · ' : ''}
                              {p.confidence} confidence
                            </div>
                          </td>
                          <td className="py-3.5 px-4">
                            <RiskBadge risk={p.risk_level} />
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openForecastDetail(p);
                              }}
                              className="text-xs font-semibold text-[#1E6B57] hover:underline"
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                <div className="px-5 py-3 border-t border-[#E7EDF2] bg-[#F7F9FC]/50 flex items-center justify-between text-xs text-[#718096]">
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={pagination.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E7EDF2] text-[#253449] disabled:opacity-40 hover:bg-[#F7F9FC]"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={pagination.page >= pagination.totalPages}
                      onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E7EDF2] text-[#253449] disabled:opacity-40 hover:bg-[#F7F9FC]"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* TAB 2: MODULE B — AI SURPLUS STOCK DETECTION */}
      {activeTab === 'surplus' && (
        <div className="space-y-5">
          <SurfaceCard padding="p-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-[#4A5568]">
                <ShieldCheck className="w-4 h-4 text-[#1E6B57] shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-[#253449]">Safety Stock & Expiry Safeguards Active: </span>
                  Expired medicines and batches with &lt;7 days to expiry are strictly excluded. Confirmed transferable
                  quantities always preserve the supplying hospital&apos;s calculated safety stock plus committed outgoing
                  transfers and pending requests.
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#253449] shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={nearExpiryOnly}
                  onChange={(e) => setNearExpiryOnly(e.target.checked)}
                  className="rounded border-[#CBD5E1] text-[#1E6B57] focus:ring-[#A8DCCB]"
                />
                Near-Expiry Priority Only (≤45 days)
              </label>
            </div>
          </SurfaceCard>

          {surplusItems.length === 0 ? (
            <SurfaceCard>
              <EmptyState
                title="No safely transferable surplus detected"
                description="No verified hospital currently holds usable non-expired inventory above its protected safety stock threshold for your filter."
              />
            </SurfaceCard>
          ) : (
            <div className="space-y-4">
              {surplusItems.map((item) => (
                <SurfaceCard key={item.key}>
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[#253449]">{item.medicine_name}</h3>
                        <span className="text-xs px-2 py-0.5 rounded bg-[#EAF7F1] text-[#1E6B57] font-medium">
                          {item.hospital_name}
                        </span>
                        {item.is_near_expiry_priority && (
                          <span className="text-xs px-2 py-0.5 rounded bg-[#FFF1D6] text-[#92400E] font-semibold">
                            Near-Expiry Priority ({item.days_to_expiry}d left)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#718096]">
                        {item.category} · Earliest usable expiry: <strong className="text-[#253449]">{formatDate(item.earliest_expiry_date)}</strong> ({item.days_to_expiry} days) · Method: {item.calculation_method}
                      </p>
                      <p className="text-xs text-[#4A5568] pt-1">{item.reasoning}</p>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                      <div className="bg-[#F7F9FC] rounded-lg px-3 py-2 border border-[#E7EDF2]">
                        <div className="text-[11px] text-[#718096]">Available</div>
                        <div className="text-sm font-bold text-[#253449] tabular-nums">
                          {item.available_quantity} {item.unit}
                        </div>
                      </div>
                      <div className="bg-[#F7F9FC] rounded-lg px-3 py-2 border border-[#E7EDF2]">
                        <div className="text-[11px] text-[#718096]">Safety Stock Held</div>
                        <div className="text-sm font-bold text-[#253449] tabular-nums">
                          {item.safety_stock_quantity} {item.unit}
                        </div>
                      </div>
                      <div className="bg-[#EDF5FC] rounded-lg px-3 py-2 border border-[#C9E5F5]">
                        <div className="text-[11px] text-[#1D557A]">Potential Surplus</div>
                        <div className="text-sm font-bold text-[#1D557A] tabular-nums">
                          {item.potential_surplus_quantity} {item.unit}
                        </div>
                      </div>
                      <div className="bg-[#EAF7F1] rounded-lg px-3 py-2 border border-[#A8DCCB]">
                        <div className="text-[11px] text-[#1E6B57]">Confirmed Transferable</div>
                        <div className="text-sm font-bold text-[#1E6B57] tabular-nums">
                          {item.confirmed_transferable_quantity} {item.unit}
                        </div>
                      </div>
                    </div>
                  </div>

                  {item.potential_receivers.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-[#E7EDF2]">
                      <div className="text-xs font-semibold text-[#253449] mb-2">
                        Potential Receiving Hospitals in Network
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {item.potential_receivers.map((rec) => (
                          <div
                            key={rec.hospital_id}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2] text-xs"
                          >
                            <span className="font-medium text-[#253449]">{rec.hospital_name}</span>
                            <RiskBadge risk={rec.risk_level} />
                            <span className="text-[#718096] tabular-nums">
                              Stock: {rec.current_stock} · {rec.distance_km} km
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </SurfaceCard>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MODULE C — INTELLIGENT HOSPITAL MATCHING */}
      {activeTab === 'matching' && (
        <div className="space-y-5">
          <div className="bg-[#EDF5FC] border border-[#C9E5F5] rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-[#1D557A]">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Human-in-the-Loop Governance: </span>
              Hospital matching scores (0–100) transparently evaluate transferable stock coverage (30 pts), expiry
              suitability (25 pts), geographic distance (20 pts), supplier post-transfer safety margin (15 pts), and
              urgency alignment (10 pts). Transfers are <strong>never auto-approved or auto-executed</strong>—authorized
              hospital staff must review and submit each request.
            </div>
          </div>

          {matchingItems.length === 0 ? (
            <SurfaceCard>
              <EmptyState
                title="No redistribution matches needed right now"
                description="Either there are no open shortage risks in your scope or no verified supplier currently holds surplus stock above safety margins."
              />
            </SurfaceCard>
          ) : (
            <div className="space-y-5">
              {matchingItems.map((match) => (
                <SurfaceCard key={match.match_id}>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-[#E7EDF2]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[#253449]">
                          {match.medicine_name} → {match.requesting_hospital_name}
                        </h3>
                        <RiskBadge risk={match.requester_risk_level} />
                        <span className="text-xs px-2 py-0.5 rounded bg-[#F7F9FC] border border-[#E7EDF2] text-[#4A5568]">
                          {match.context_type === 'pending_request'
                            ? `Open Request ${match.request_id}`
                            : 'Proactive Stockout Prevention'}
                        </span>
                      </div>
                      <p className="text-xs text-[#718096] mt-1">
                        Estimated Need: <strong className="text-[#253449] tabular-nums">{match.needed_quantity} {match.unit}</strong> · Urgency: <strong className="text-[#253449]">{match.urgency}</strong>
                        {match.requester_days_remaining != null && (
                          <> · Est. Days Remaining: <strong className="text-[#253449] tabular-nums">{match.requester_days_remaining}d</strong></>
                        )}
                      </p>
                    </div>
                    <span className="text-[11px] font-medium text-[#718096] inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#1E6B57]" />
                      Requires authorized human approval
                    </span>
                  </div>

                  <div className="mt-4 space-y-3">
                    {match.candidates.map((cand, idx) => {
                      const canRequestDirectly =
                        (user?.role === 'hospital' || user?.role === 'pharmacist') &&
                        user.hospital_id === match.requesting_hospital_id;

                      return (
                        <div
                          key={`${match.match_id}-${cand.supplier_hospital_id}`}
                          className="rounded-xl border border-[#E7EDF2] bg-[#F7F9FC]/60 p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                        >
                          <div className="space-y-1.5 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="w-6 h-6 rounded-md bg-[#EAF7F1] text-[#1E6B57] text-xs font-bold flex items-center justify-center tabular-nums">
                                #{idx + 1}
                              </span>
                              <span className="font-semibold text-sm text-[#253449]">
                                {cand.supplier_hospital_name}
                              </span>
                              <span className="text-xs font-bold px-2 py-0.5 rounded bg-[#EAF7F1] text-[#1E6B57] tabular-nums">
                                Match Score: {cand.score}/100
                              </span>
                              <span className="text-xs text-[#718096] inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {cand.distance_km != null ? `${cand.distance_km} km` : 'Distance N/A'} · {cand.transport_feasibility}
                              </span>
                            </div>

                            <p className="text-xs text-[#4A5568]">{cand.explanation}</p>

                            {/* Transparent 5-Factor Score Breakdown */}
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#718096] pt-1 tabular-nums">
                              <span>Availability: <strong className="text-[#253449]">{cand.score_breakdown.availability_score}/30</strong></span>
                              <span>Expiry Window: <strong className="text-[#253449]">{cand.score_breakdown.expiry_score}/25</strong></span>
                              <span>Distance: <strong className="text-[#253449]">{cand.score_breakdown.distance_score}/20</strong></span>
                              <span>Safety Margin: <strong className="text-[#253449]">{cand.score_breakdown.safety_margin_score}/15</strong></span>
                              <span>Urgency Fit: <strong className="text-[#253449]">{cand.score_breakdown.urgency_bonus}/10</strong></span>
                              <span>Batch: <strong className="text-[#253449]">{cand.batch_number}</strong> (exp {formatDate(cand.expiry_date)})</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <div className="text-xs text-[#718096]">Safe Transferable</div>
                              <div className="text-sm font-bold text-[#1E6B57]">
                                {cand.transferable_quantity} {match.unit}
                              </div>
                              <div className="text-[11px] text-[#718096]">
                                Post-risk: {cand.supplier_post_transfer_risk}
                              </div>
                            </div>

                            {canRequestDirectly ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setTransferModal({
                                    match,
                                    candidate: cand,
                                    qty: String(Math.min(match.needed_quantity, cand.transferable_quantity)),
                                    urgency: match.urgency,
                                    reason: `AI Intelligence recommendation (Score ${cand.score}/100): ${match.medicine_name} shortage prevention for ${match.requesting_hospital_name}.`,
                                  })
                                }
                                className={primaryBtnClass}
                              >
                                Request Transfer
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onNavigate('/requests')}
                                className={secondaryBtnClass}
                              >
                                View Requests
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </SurfaceCard>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: MODULE D — GEMINI-POWERED MEDTRUST AI ASSISTANT */}
      {activeTab === 'assistant' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left Panel: Suggested Prompts & Grounding Disclosure */}
          <div className="space-y-4">
            <SurfaceCard>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-[#253449]">Grounded Inventory Assistant</h3>
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                    meta?.geminiConfigured
                      ? 'bg-[#DDF3E6] text-[#166534]'
                      : 'bg-[#FFF1D6] text-[#92400E]'
                  }`}
                >
                  {meta?.geminiConfigured ? 'Gemini Ready' : 'API Key Missing'}
                </span>
              </div>
              <p className="text-xs text-[#718096] leading-relaxed">
                Ask questions about stockout risks, surplus availability, transfer recommendations, or expiring batches.
                All answers are generated server-side by Gemini strictly grounded in your authorized MedTrust SQLite
                records.
              </p>

              <div className="mt-4 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#718096]">
                  Quick Questions
                </div>
                {quickPrompts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={chatSending}
                    onClick={() => handleSendChat(q)}
                    className="w-full text-left text-xs p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2] text-[#253449] hover:border-[#A8DCCB] hover:bg-[#EAF7F1]/40 transition-colors disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </SurfaceCard>

            <SurfaceCard className="bg-[#F7F9FC]/60">
              <h4 className="text-xs font-semibold text-[#253449] mb-1.5">Responsible AI Safeguards</h4>
              <ul className="text-xs text-[#718096] space-y-1.5 list-disc pl-4">
                <li>Strictly scoped to your logged-in role and hospital permissions.</li>
                <li>Never fabricates historical usage or missing database values.</li>
                <li>Does not execute transfers automatically or provide clinical treatment advice.</li>
                <li>API credentials stay strictly on the backend server.</li>
              </ul>
            </SurfaceCard>
          </div>

          {/* Right Panel: Conversation Window */}
          <SurfaceCard padding="p-0" className="lg:col-span-2 flex flex-col h-[580px] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E7EDF2] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#253449]">MedTrust AI Assistant</h3>
                <p className="text-[11px] text-[#718096]">
                  Server-side Gemini ({meta?.geminiModel || 'gemini-4-hydrogen'}) · Grounded in live MedTrust database
                </p>
              </div>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearChat}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#718096] hover:text-[#991B1B] px-2.5 py-1.5 rounded-lg hover:bg-[#FCE5E5]/50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Chat
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#F7F9FC]/40">
              {messages.length === 0 && !chatSending && (
                <div className="h-full flex items-center justify-center">
                  <EmptyState
                    title="Ask MedTrust AI Assistant"
                    description="Choose a quick question on the left or ask about current stockout risks, surplus medicines, expiring batches, or transfer priorities."
                  />
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-[#1E6B57] text-white'
                        : 'bg-white border border-[#E7EDF2] text-[#253449] shadow-[0_1px_2px_rgba(37,52,73,0.04)]'
                    }`}
                  >
                    {m.message}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#718096] px-1">
                    <span>{formatDateTime(m.created_at)}</span>
                    {m.role === 'assistant' && m.grounding && (
                      <span className="px-2 py-0.5 rounded bg-[#EDF5FC] text-[#1D557A] font-medium">
                        Gemini Explanation · Grounded in {m.grounding.recordsAnalyzed.predictionsCount} forecasts,{' '}
                        {m.grounding.recordsAnalyzed.surplusCount} surplus &{' '}
                        {m.grounding.recordsAnalyzed.matchingCount} matches ({m.grounding.scope})
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {chatSending && (
                <div className="flex items-start">
                  <div className="bg-white border border-[#E7EDF2] rounded-2xl px-4 py-3 text-xs text-[#718096] flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#1E6B57]" />
                    Retrieving authorized inventory records and generating grounded explanation...
                  </div>
                </div>
              )}

              {chatError && (
                <div className="rounded-xl bg-[#FCE5E5] border border-[#FECACA] px-4 py-3 text-xs text-[#991B1B] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{chatError}</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendChat();
              }}
              className="p-3.5 border-t border-[#E7EDF2] bg-white flex items-center gap-2.5"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask about stockout risks, surplus hospitals, expiry alerts, or transfer recommendations..."
                disabled={chatSending}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={chatSending || !chatInput.trim()}
                className={primaryBtnClass}
              >
                <Send className="w-4 h-4" />
                Ask AI
              </button>
            </form>
          </SurfaceCard>
        </div>
      )}

      {/* TAB 5: PERSISTED AI INSIGHTS HISTORY */}
      {activeTab === 'history' && (
        <SurfaceCard padding="p-0" className="overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E7EDF2] flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-[#253449]">AI Insights Audit History</h3>
              <p className="text-xs text-[#718096]">
                Saved point-in-time forecasting snapshots persisted in SQLite for compliance review.
              </p>
            </div>
            <button type="button" onClick={handleSaveSnapshot} className={softMintBtnClass}>
              <FileSpreadsheet className="w-4 h-4" />
              Capture New Snapshot
            </button>
          </div>
          {insightsHistory.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No saved insight snapshots yet"
                description="Click 'Capture New Snapshot' to record a timestamped summary of current stockout risks, surplus, and redistribution opportunities."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-[#F7F9FC] border-b border-[#E7EDF2] text-[11px] font-semibold uppercase tracking-wider text-[#718096]">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Scope / Hospital</th>
                    <th className="py-3 px-4">Risk</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EDF2]">
                  {insightsHistory.map((item) => (
                    <tr key={item.id} className="hover:bg-[#F7F9FC]/60">
                      <td className="py-3 px-4 text-xs text-[#718096] whitespace-nowrap">
                        {formatDateTime(item.created_at)}
                      </td>
                      <td className="py-3 px-4 font-medium text-[#253449]">{item.hospital_name}</td>
                      <td className="py-3 px-4">
                        {item.risk_level && ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(item.risk_level) ? (
                          <RiskBadge risk={item.risk_level as AiRiskLevel} />
                        ) : (
                          <span className="text-xs text-[#718096]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#4A5568]">{item.method}</td>
                      <td className="py-3 px-4 text-xs text-[#253449]">{item.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>
      )}

      {/* MODAL: FORECAST BREAKDOWN & CONSUMPTION CURVE */}
      <Modal
        open={detailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        title={detailData ? `${detailData.prediction.medicine_name} — Forecast Breakdown` : 'Forecast Breakdown'}
        subtitle={detailData ? `${detailData.prediction.hospital_name} (${detailData.prediction.hospital_city})` : undefined}
        maxWidth="max-w-3xl"
      >
        {detailLoading || !detailData ? (
          <LoadingBlock rows={5} />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E7EDF2]">
              <div className="flex items-center gap-2">
                <RiskBadge risk={detailData.prediction.risk_level} />
                <span className="text-xs px-2 py-0.5 rounded bg-[#EDF5FC] text-[#1D557A] font-medium">
                  Confidence: {detailData.prediction.confidence}
                </span>
                {detailData.prediction.uses_sample_data && (
                  <span className="text-xs px-2 py-0.5 rounded bg-[#FFF1D6] text-[#92400E] font-medium">
                    Includes Sample Test History
                  </span>
                )}
              </div>
              <span className="text-xs text-[#718096] inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                Updated {formatDateTime(detailData.prediction.last_updated_at)}
              </span>
            </div>

            {/* Key Supporting Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#F7F9FC] rounded-lg p-3 border border-[#E7EDF2]">
                <div className="text-[11px] text-[#718096]">Usable Stock</div>
                <div className="text-base font-bold text-[#253449] tabular-nums">
                  {detailData.prediction.current_stock} {detailData.prediction.unit}
                </div>
              </div>
              <div className="bg-[#F7F9FC] rounded-lg p-3 border border-[#E7EDF2]">
                <div className="text-[11px] text-[#718096]">Net Projected</div>
                <div className="text-base font-bold text-[#253449] tabular-nums">
                  {detailData.prediction.net_projected_stock} {detailData.prediction.unit}
                </div>
              </div>
              <div className="bg-[#F7F9FC] rounded-lg p-3 border border-[#E7EDF2]">
                <div className="text-[11px] text-[#718096]">Weighted Daily Use</div>
                <div className="text-base font-bold text-[#253449] tabular-nums">
                  {detailData.prediction.weighted_daily_consumption != null
                    ? `${detailData.prediction.weighted_daily_consumption}/day`
                    : 'Insufficient'}
                </div>
              </div>
              <div className="bg-[#F7F9FC] rounded-lg p-3 border border-[#E7EDF2]">
                <div className="text-[11px] text-[#718096]">Est. Days Remaining</div>
                <div className="text-base font-bold text-[#253449] tabular-nums">
                  {detailData.prediction.estimated_days_remaining != null
                    ? `${detailData.prediction.estimated_days_remaining} days`
                    : 'N/A'}
                </div>
              </div>
            </div>

            {/* Transparent Reasoning & Recommended Action */}
            <div className="space-y-2.5 text-xs">
              <div className="rounded-xl bg-[#EAF7F1]/60 border border-[#A8DCCB] p-3.5">
                <div className="font-semibold text-[#1E6B57] mb-1">AI Insight</div>
                <p className="text-[#253449] leading-relaxed">{detailData.prediction.ai_insight}</p>
              </div>
              <div className="rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] p-3.5 space-y-1.5">
                <div>
                  <span className="font-semibold text-[#253449]">Calculation Method: </span>
                  <span className="text-[#4A5568]">{detailData.prediction.calculation_method}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#253449]">Supporting Data & Math: </span>
                  <span className="text-[#4A5568]">{detailData.prediction.reasoning}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#253449]">Recommended Action: </span>
                  <span className="text-[#1E6B57] font-medium">{detailData.prediction.recommended_action}</span>
                </div>
              </div>
            </div>

            {/* Historical Consumption & 7-Day Stock Projection */}
            {detailData.dailyHistory.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-[#253449] mb-2">
                  Recorded Daily Consumption ({detailData.dailyHistory.length} days)
                </h4>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={detailData.dailyHistory}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#718096' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#718096' }} />
                      <Tooltip />
                      <Bar dataKey="quantity_consumed" name="Consumed" fill="#5BA4CF" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {detailData.projectedTrajectory.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-[#253449] mb-2">
                  Projected 7-Day Usable Stock Depletion Curve
                </h4>
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={detailData.projectedTrajectory}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E7EDF2" />
                      <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#718096' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#718096' }} />
                      <Tooltip />
                      <Line
                        type="monotone"
                        dataKey="projectedStock"
                        name="Projected Stock"
                        stroke="#DC2626"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* MODAL: LOG REAL DAILY CONSUMPTION */}
      <Modal
        open={logModalOpen}
        onClose={() => setLogModalOpen(false)}
        title="Log Daily Medicine Consumption"
        subtitle="Record authentic daily dispensing volume to power statistical stockout forecasting."
      >
        <form onSubmit={handleLogConsumption} className="space-y-4">
          {user?.role === 'admin' && meta && (
            <div>
              <label className="block text-xs font-semibold text-[#253449] mb-1">Hospital</label>
              <select
                required
                value={logForm.hospital_id}
                onChange={(e) => setLogForm((f) => ({ ...f, hospital_id: e.target.value }))}
                className={inputClass}
              >
                {meta.hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#253449] mb-1">Medicine</label>
            <select
              required
              value={logForm.medicine_id}
              onChange={(e) => setLogForm((f) => ({ ...f, medicine_id: e.target.value }))}
              className={inputClass}
            >
              {meta?.medicines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.unit})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#253449] mb-1">Date</label>
              <input
                type="date"
                required
                value={logForm.record_date}
                onChange={(e) => setLogForm((f) => ({ ...f, record_date: e.target.value }))}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#253449] mb-1">Quantity Consumed</label>
              <input
                type="number"
                min={0}
                step="any"
                required
                value={logForm.quantity_consumed}
                onChange={(e) => setLogForm((f) => ({ ...f, quantity_consumed: e.target.value }))}
                placeholder="e.g., 14"
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#253449] mb-1">Notes (Optional)</label>
            <input
              type="text"
              value={logForm.notes}
              onChange={(e) => setLogForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="e.g., ICU & ER daily dispensing sheet"
              className={inputClass}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setLogModalOpen(false)} className={secondaryBtnClass}>
              Cancel
            </button>
            <button type="submit" disabled={logSubmitting} className={primaryBtnClass}>
              {logSubmitting ? 'Saving...' : 'Save Consumption Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: HUMAN-APPROVED TRANSFER REQUEST INITIATION */}
      <Modal
        open={Boolean(transferModal)}
        onClose={() => setTransferModal(null)}
        title="Confirm Transfer Request (Human Approval)"
        subtitle="Submitting this request notifies the supplying hospital for manual pharmacist review and approval."
      >
        {transferModal && (
          <form onSubmit={handleInitiateTransferRequest} className="space-y-4">
            <div className="rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] p-3.5 text-xs space-y-1">
              <div>
                <span className="text-[#718096]">Medicine: </span>
                <strong className="text-[#253449]">{transferModal.match.medicine_name}</strong>
              </div>
              <div>
                <span className="text-[#718096]">Recommended Supplier: </span>
                <strong className="text-[#253449]">{transferModal.candidate.supplier_hospital_name}</strong> (Score{' '}
                {transferModal.candidate.score}/100)
              </div>
              <div>
                <span className="text-[#718096]">Max Safe Transferable: </span>
                <strong className="text-[#1E6B57]">
                  {transferModal.candidate.transferable_quantity} {transferModal.match.unit}
                </strong>{' '}
                (Batch {transferModal.candidate.batch_number}, exp {formatDate(transferModal.candidate.expiry_date)})
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#253449] mb-1">
                  Requested Quantity ({transferModal.match.unit})
                </label>
                <input
                  type="number"
                  min={1}
                  max={transferModal.candidate.transferable_quantity}
                  required
                  value={transferModal.qty}
                  onChange={(e) => setTransferModal((prev) => (prev ? { ...prev, qty: e.target.value } : null))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#253449] mb-1">Urgency</label>
                <select
                  value={transferModal.urgency}
                  onChange={(e) =>
                    setTransferModal((prev) =>
                      prev ? { ...prev, urgency: e.target.value as 'Routine' | 'High' | 'Critical' } : null
                    )
                  }
                  className={inputClass}
                >
                  <option value="Routine">Routine</option>
                  <option value="High">High</option>
                  <option value="Critical">Critical</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#253449] mb-1">Clinical / Operational Reason</label>
              <textarea
                rows={3}
                required
                value={transferModal.reason}
                onChange={(e) => setTransferModal((prev) => (prev ? { ...prev, reason: e.target.value } : null))}
                className={inputClass}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setTransferModal(null)} className={secondaryBtnClass}>
                Cancel
              </button>
              <button type="submit" disabled={transferSubmitting} className={primaryBtnClass}>
                {transferSubmitting ? 'Submitting...' : 'Submit Medicine Request'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
