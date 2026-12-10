import { db, generateId, haversineKm } from './db.ts';
import { syncRealConsumptionFromTransactions } from './ai-db.ts';

export type AiRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface StockoutPrediction {
  key: string;
  hospital_id: string;
  hospital_name: string;
  hospital_city: string;
  hospital_verification_status: string;
  medicine_id: string;
  medicine_name: string;
  category: string;
  unit: string;
  current_stock: number;
  expired_stock: number;
  minimum_required: number;
  lead_time_days: number;
  earliest_valid_expiry: string | null;
  days_to_earliest_expiry: number | null;
  pending_incoming_requests: number;
  incoming_confirmed_transfers: number;
  outgoing_confirmed_transfers: number;
  net_projected_stock: number;
  // Historical consumption & statistical forecasting fields
  historical_days_count: number;
  data_sources: string[];
  uses_sample_data: boolean;
  has_sufficient_history: boolean;
  average_daily_consumption: number | null;
  weighted_daily_consumption: number | null;
  consumption_trend: 'Rising' | 'Stable' | 'Declining' | 'Insufficient Data';
  trend_slope_per_day: number | null;
  estimated_days_remaining: number | null;
  estimated_stockout_date: string | null;
  future_7d_requirement: number | null;
  future_14d_requirement: number | null;
  risk_level: AiRiskLevel;
  confidence: 'High' | 'Moderate' | 'Low' | 'Insufficient Data';
  calculation_method: string;
  reasoning: string;
  ai_insight: string;
  recommended_action: string;
  last_updated_at: string;
}

export interface SurplusAnalysisItem {
  key: string;
  hospital_id: string;
  hospital_name: string;
  hospital_city: string;
  medicine_id: string;
  medicine_name: string;
  category: string;
  unit: string;
  available_quantity: number;
  estimated_required_quantity: number;
  safety_stock_quantity: number;
  committed_outgoing_quantity: number;
  pending_requests_against_supplier: number;
  potential_surplus_quantity: number;
  confirmed_transferable_quantity: number;
  earliest_expiry_date: string;
  days_to_expiry: number;
  is_near_expiry_priority: boolean;
  uses_sample_data: boolean;
  calculation_method: string;
  reasoning: string;
  potential_receivers: {
    hospital_id: string;
    hospital_name: string;
    risk_level: AiRiskLevel;
    current_stock: number;
    estimated_days_remaining: number | null;
    distance_km: number;
  }[];
  last_updated_at: string;
}

export interface HospitalMatchCandidate {
  supplier_hospital_id: string;
  supplier_hospital_name: string;
  supplier_city: string;
  supplier_phone: string;
  supplier_contact: string;
  source_inventory_id: string;
  batch_number: string;
  expiry_date: string;
  days_to_expiry: number;
  available_quantity: number;
  safety_stock_quantity: number;
  transferable_quantity: number;
  distance_km: number | null;
  transport_feasibility: 'Rapid Local Courier (<5 km)' | 'Standard City Transit (5-12 km)' | 'Extended Metro Transit (>12 km)' | 'Coordinates Unavailable';
  supplier_post_transfer_risk: AiRiskLevel;
  score: number;
  score_breakdown: {
    availability_score: number;
    expiry_score: number;
    distance_score: number;
    safety_margin_score: number;
    urgency_bonus: number;
  };
  explanation: string;
}

export interface HospitalMatchRecommendation {
  match_id: string;
  context_type: 'pending_request' | 'stockout_risk';
  request_id: string | null;
  urgency: 'Routine' | 'High' | 'Critical';
  requesting_hospital_id: string;
  requesting_hospital_name: string;
  medicine_id: string;
  medicine_name: string;
  category: string;
  unit: string;
  needed_quantity: number;
  requester_risk_level: AiRiskLevel;
  requester_days_remaining: number | null;
  candidates: HospitalMatchCandidate[];
  requires_human_approval: true;
  last_updated_at: string;
}

// --- Lightweight TTL Cache (invalidated immediately on any DB write) ---
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const CACHE_TTL_MS = 20_000;
const engineCache = new Map<string, CacheEntry<any>>();

export function invalidateAiCache(): void {
  engineCache.clear();
}

function getCached<T>(key: string, compute: () => T): T {
  const hit = engineCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T;
  }
  const val = compute();
  engineCache.set(key, { value: val, expiresAt: Date.now() + CACHE_TTL_MS });
  return val;
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + Math.max(0, Math.round(days)));
  return d.toISOString().slice(0, 10);
}

/**
 * Computes Linearly Weighted Moving Average (WMA) and Ordinary Least Squares (OLS)
 * daily consumption trend slope from chronological daily consumption points.
 */
export function computeConsumptionStats(dailyValues: number[]): {
  simpleAverage: number;
  weightedAverage: number;
  slopePerDay: number;
  trend: 'Rising' | 'Stable' | 'Declining';
} {
  const n = dailyValues.length;
  if (n === 0) {
    return {
      simpleAverage: 0,
      weightedAverage: 0,
      slopePerDay: 0,
      trend: 'Stable',
    };
  }
  const simpleAverage = dailyValues.reduce((s, v) => s + v, 0) / n;

  // Linearly weighted moving average: more recent days carry proportionally higher weight (1..n)
  let weightSum = 0;
  let weightedSum = 0;
  for (let i = 0; i < n; i++) {
    const w = i + 1;
    weightSum += w;
    weightedSum += dailyValues[i] * w;
  }
  const weightedAverage = weightedSum / weightSum;

  // OLS linear regression slope on x = 0..n-1
  const meanX = (n - 1) / 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (dailyValues[i] - simpleAverage);
    den += dx * dx;
  }
  const slopePerDay = den > 0 ? num / den : 0;

  let trend: 'Rising' | 'Stable' | 'Declining' = 'Stable';
  const relSlope = simpleAverage > 0 ? slopePerDay / simpleAverage : 0;
  if (relSlope >= 0.03) trend = 'Rising';
  else if (relSlope <= -0.03) trend = 'Declining';

  return {
    simpleAverage: Math.round(simpleAverage * 100) / 100,
    weightedAverage: Math.round(weightedAverage * 100) / 100,
    slopePerDay: Math.round(slopePerDay * 100) / 100,
    trend,
  };
}

/**
 * MODULE A: Genuine Stockout Forecasting Engine
 * Uses actual SQLite inventory, transfers, pending requests, expiry dates, and
 * daily_consumption_records (never invents consumption history when < 3 days exist).
 */
export function computeStockoutPredictions(options?: {
  hospitalId?: string | null;
  lookbackDays?: number;
}): StockoutPrediction[] {
  const lookbackDays = Math.min(90, Math.max(7, options?.lookbackDays || 30));
  const cacheKey = `predictions:${options?.hospitalId || 'all'}:${lookbackDays}`;

  return getCached(cacheKey, () => {
    syncRealConsumptionFromTransactions();
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(todayStr).getTime();
    const cutoffDate = new Date(todayMs - lookbackDays * 86400 * 1000).toISOString().slice(0, 10);
    const nowIso = new Date().toISOString();

    const invRows = (
      options?.hospitalId
        ? db
            .prepare(
              `SELECT i.*, m.name as medicine_name, m.category, m.unit,
                      h.name as hospital_name, h.city as hospital_city,
                      h.verification_status as hospital_verification_status
               FROM inventory i
               JOIN medicines m ON m.id = i.medicine_id
               JOIN hospitals h ON h.id = i.hospital_id
               WHERE i.hospital_id = ?
               ORDER BY h.name ASC, m.name ASC`
            )
            .all(options.hospitalId)
        : db
            .prepare(
              `SELECT i.*, m.name as medicine_name, m.category, m.unit,
                      h.name as hospital_name, h.city as hospital_city,
                      h.verification_status as hospital_verification_status
               FROM inventory i
               JOIN medicines m ON m.id = i.medicine_id
               JOIN hospitals h ON h.id = i.hospital_id
               ORDER BY h.name ASC, m.name ASC`
            )
            .all()
    ) as any[];

    // Aggregate batches by (hospital_id, medicine_id)
    const grouped = new Map<string, any>();
    for (const r of invRows) {
      const key = `${r.hospital_id}::${r.medicine_id}`;
      const isExpired = r.expiry_date <= todayStr;
      if (!grouped.has(key)) {
        grouped.set(key, {
          key,
          hospital_id: r.hospital_id,
          hospital_name: r.hospital_name,
          hospital_city: r.hospital_city,
          hospital_verification_status: r.hospital_verification_status,
          medicine_id: r.medicine_id,
          medicine_name: r.medicine_name,
          category: r.category,
          unit: r.unit,
          current_stock: 0,
          expired_stock: 0,
          minimum_required: Number(r.minimum_required),
          lead_time_days: Number(r.lead_time_days) || 4,
          earliest_valid_expiry: null as string | null,
          last_updated_at: r.last_updated_at,
        });
      }
      const g = grouped.get(key);
      if (isExpired) {
        g.expired_stock += Number(r.available_quantity);
      } else {
        g.current_stock += Number(r.available_quantity);
        if (!g.earliest_valid_expiry || r.expiry_date < g.earliest_valid_expiry) {
          g.earliest_valid_expiry = r.expiry_date;
        }
      }
      g.minimum_required = Math.max(g.minimum_required, Number(r.minimum_required));
      if (r.last_updated_at > g.last_updated_at) g.last_updated_at = r.last_updated_at;
    }

    // Load active transfers (confirmed but not yet inventory_settled)
    const activeTransfers = db
      .prepare(
        `SELECT sender_hospital_id, receiver_hospital_id, medicine_id, quantity
         FROM transfers
         WHERE inventory_settled = 0
           AND status IN ('Accepted', 'Partially Accepted', 'Preparing', 'Ready for Dispatch', 'Dispatched', 'In Transit')`
      )
      .all() as any[];

    const incomingTrfMap = new Map<string, number>();
    const outgoingTrfMap = new Map<string, number>();
    for (const t of activeTransfers) {
      const inKey = `${t.receiver_hospital_id}::${t.medicine_id}`;
      const outKey = `${t.sender_hospital_id}::${t.medicine_id}`;
      incomingTrfMap.set(inKey, (incomingTrfMap.get(inKey) || 0) + Number(t.quantity));
      outgoingTrfMap.set(outKey, (outgoingTrfMap.get(outKey) || 0) + Number(t.quantity));
    }

    // Load pending incoming medicine requests (requested by hospital, awaiting approval)
    const pendingReqs = db
      .prepare(
        `SELECT requester_hospital_id, medicine_id, SUM(requested_quantity) as qty
         FROM medicine_requests
         WHERE status IN ('Pending', 'Under Review')
         GROUP BY requester_hospital_id, medicine_id`
      )
      .all() as any[];
    const pendingReqMap = new Map<string, number>();
    for (const r of pendingReqs) {
      pendingReqMap.set(`${r.requester_hospital_id}::${r.medicine_id}`, Number(r.qty));
    }

    // Load daily consumption history in lookback window
    const dcrRows = db
      .prepare(
        `SELECT hospital_id, medicine_id, record_date,
                SUM(quantity_consumed) as qty,
                GROUP_CONCAT(DISTINCT source) as sources
         FROM daily_consumption_records
         WHERE record_date >= ?
         GROUP BY hospital_id, medicine_id, record_date
         ORDER BY record_date ASC`
      )
      .all(cutoffDate) as any[];

    const dcrMap = new Map<string, { date: string; qty: number; sources: string[] }[]>();
    for (const row of dcrRows) {
      const key = `${row.hospital_id}::${row.medicine_id}`;
      const list = dcrMap.get(key) || [];
      list.push({
        date: row.record_date,
        qty: Number(row.qty),
        sources: String(row.sources || '').split(',').filter(Boolean),
      });
      dcrMap.set(key, list);
    }

    const predictions: StockoutPrediction[] = [];
    for (const g of grouped.values()) {
      const incomingTrf = incomingTrfMap.get(g.key) || 0;
      const outgoingTrf = outgoingTrfMap.get(g.key) || 0;
      const pendingReq = pendingReqMap.get(g.key) || 0;
      const netProjected = Math.max(0, g.current_stock + incomingTrf - outgoingTrf);

      const daysToExpiry = g.earliest_valid_expiry
        ? Math.ceil((new Date(g.earliest_valid_expiry).getTime() - todayMs) / 86400000)
        : null;

      const history = dcrMap.get(g.key) || [];
      const dataSources = Array.from(new Set(history.flatMap((h) => h.sources)));
      const usesSampleData = dataSources.includes('sample_baseline');
      const hasSufficientHistory = history.length >= 3 && history.some((h) => h.qty > 0);

      let avgDaily: number | null = null;
      let weightedDaily: number | null = null;
      let slopePerDay: number | null = null;
      let trend: 'Rising' | 'Stable' | 'Declining' | 'Insufficient Data' = 'Insufficient Data';
      let estDaysRemaining: number | null = null;
      let estStockoutDate: string | null = null;
      let req7d: number | null = null;
      let req14d: number | null = null;
      let riskLevel: AiRiskLevel = 'LOW';
      let confidence: 'High' | 'Moderate' | 'Low' | 'Insufficient Data' = 'Insufficient Data';
      let method = 'Deterministic Stock & Threshold Check (Insufficient Historical Consumption)';
      let reasoning = '';
      let aiInsight = '';
      let recommendedAction = '';

      if (hasSufficientHistory) {
        const stats = computeConsumptionStats(history.map((h) => h.qty));
        avgDaily = stats.simpleAverage;
        weightedDaily = stats.weightedAverage;
        slopePerDay = stats.slopePerDay;
        trend = stats.trend;

        // Incorporate positive trend cautiously into projected daily demand
        const trendAdjustedDaily = Math.max(
          0.5,
          weightedDaily + (slopePerDay > 0 ? slopePerDay * 1.5 : 0)
        );
        estDaysRemaining = Math.round((netProjected / trendAdjustedDaily) * 10) / 10;
        estStockoutDate = addDaysIso(estDaysRemaining);
        req7d = Math.ceil(trendAdjustedDaily * 7);
        req14d = Math.ceil(trendAdjustedDaily * 14);

        confidence = history.length >= 7 ? 'High' : 'Moderate';
        method =
          trend === 'Stable'
            ? `Linearly Weighted Moving Average (${history.length} daily records)`
            : `Weighted Moving Average + Linear Trend Slope (${history.length} daily records)`;

        if (netProjected <= 0 || estDaysRemaining <= Math.max(3, g.lead_time_days * 0.75)) {
          riskLevel = 'CRITICAL';
        } else if (estDaysRemaining <= g.lead_time_days + 3 || g.current_stock < g.minimum_required) {
          riskLevel = 'HIGH';
        } else if (estDaysRemaining <= g.lead_time_days + 8) {
          riskLevel = 'MEDIUM';
        } else {
          riskLevel = 'LOW';
        }

        const sampleNote = usesSampleData ? ' [Includes clearly labelled sample test history]' : '';
        reasoning =
          `Calculated from ${history.length} daily consumption records${sampleNote}: ` +
          `Simple Avg ${avgDaily} ${g.unit}/day, Weighted Avg ${weightedDaily} ${g.unit}/day (${trend} trend, slope ${slopePerDay >= 0 ? '+' : ''}${slopePerDay}/day). ` +
          `Net usable stock is ${netProjected} ${g.unit} (On-hand: ${g.current_stock}, Incoming confirmed: +${incomingTrf}, Outgoing confirmed: -${outgoingTrf}).`;

        if (riskLevel === 'CRITICAL') {
          aiInsight = `Based on current usable stock (${netProjected} ${g.unit}) and recent weighted consumption (${weightedDaily} ${g.unit}/day), ${g.hospital_name} may run out of ${g.medicine_name} in approximately ${estDaysRemaining} days (${estStockoutDate}). Immediate redistribution or emergency procurement is strongly advised.`;
          recommendedAction = `Request emergency redistribution of ~${Math.max(req14d - netProjected, g.minimum_required)} ${g.unit} from a matched surplus hospital.`;
        } else if (riskLevel === 'HIGH') {
          aiInsight = `Based on current stock and recent consumption (${weightedDaily} ${g.unit}/day, ${trend.toLowerCase()} trend), ${g.hospital_name} may exhaust ${g.medicine_name} in approximately ${estDaysRemaining} days. Consider replenishment or redistribution before lead-time exposure (${g.lead_time_days} days).`;
          recommendedAction = `Initiate a replenishment or inter-hospital transfer request for ~${Math.max(req14d - netProjected, 20)} ${g.unit}.`;
        } else if (riskLevel === 'MEDIUM') {
          aiInsight = `${g.medicine_name} at ${g.hospital_name} has approximately ${estDaysRemaining} days of stock remaining at ${weightedDaily} ${g.unit}/day. Monitor daily dispensing closely.`;
          recommendedAction = `Schedule standard replenishment within the next ${Math.max(1, Math.floor(estDaysRemaining - g.lead_time_days))} days.`;
        } else {
          aiInsight = `Adequate stock estimated (~${estDaysRemaining} days cover at ${weightedDaily} ${g.unit}/day).` +
            (daysToExpiry !== null && daysToExpiry <= 45
              ? ` Note: earliest batch expires in ${daysToExpiry} days—review for surplus redistribution.`
              : '');
          recommendedAction =
            daysToExpiry !== null && daysToExpiry <= 45
              ? `Check Surplus Detection to share near-expiry units safely.`
              : `No urgent action required; maintain routine cycle counts.`;
        }
      } else {
        // HONEST FALLBACK: Never fabricate historical consumption numbers!
        if (g.current_stock <= 0) {
          riskLevel = 'CRITICAL';
        } else if (netProjected <= Math.ceil(g.minimum_required * 0.5)) {
          riskLevel = 'CRITICAL';
        } else if (netProjected < g.minimum_required) {
          riskLevel = 'HIGH';
        } else if (netProjected < Math.ceil(g.minimum_required * 1.25)) {
          riskLevel = 'MEDIUM';
        } else {
          riskLevel = 'LOW';
        }

        reasoning =
          `Insufficient historical data for reliable forecasting (${history.length} recorded consumption day${history.length === 1 ? '' : 's'}; minimum 3 required). ` +
          `Risk badge is derived deterministically from net non-expired stock (${netProjected} ${g.unit}) vs. configured minimum reserve (${g.minimum_required} ${g.unit}).`;

        aiInsight =
          g.current_stock <= 0
            ? `Insufficient historical data for reliable forecasting. However, ${g.medicine_name} currently has 0 usable non-expired units at ${g.hospital_name}${g.expired_stock > 0 ? ` (${g.expired_stock} expired units excluded)` : ''}.`
            : `Insufficient historical data for reliable forecasting. Log at least 3 days of dispensing/consumption records for ${g.medicine_name} to enable weighted moving average stockout dates.`;

        recommendedAction =
          riskLevel === 'CRITICAL' || riskLevel === 'HIGH'
            ? `Log daily consumption and consider requesting stock (current net ${netProjected} vs min ${g.minimum_required} ${g.unit}).`
            : `Record daily consumption entries to unlock statistical demand forecasting.`;
      }

      predictions.push({
        key: g.key,
        hospital_id: g.hospital_id,
        hospital_name: g.hospital_name,
        hospital_city: g.hospital_city,
        hospital_verification_status: g.hospital_verification_status,
        medicine_id: g.medicine_id,
        medicine_name: g.medicine_name,
        category: g.category,
        unit: g.unit,
        current_stock: g.current_stock,
        expired_stock: g.expired_stock,
        minimum_required: g.minimum_required,
        lead_time_days: g.lead_time_days,
        earliest_valid_expiry: g.earliest_valid_expiry,
        days_to_earliest_expiry: daysToExpiry,
        pending_incoming_requests: pendingReq,
        incoming_confirmed_transfers: incomingTrf,
        outgoing_confirmed_transfers: outgoingTrf,
        net_projected_stock: netProjected,
        historical_days_count: history.length,
        data_sources: dataSources,
        uses_sample_data: usesSampleData,
        has_sufficient_history: hasSufficientHistory,
        average_daily_consumption: avgDaily,
        weighted_daily_consumption: weightedDaily,
        consumption_trend: trend,
        trend_slope_per_day: slopePerDay,
        estimated_days_remaining: estDaysRemaining,
        estimated_stockout_date: estStockoutDate,
        future_7d_requirement: req7d,
        future_14d_requirement: req14d,
        risk_level: riskLevel,
        confidence,
        calculation_method: method,
        reasoning,
        ai_insight: aiInsight,
        recommended_action: recommendedAction,
        last_updated_at: nowIso,
      });
    }

    const riskOrder: Record<AiRiskLevel, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    return predictions.sort((a, b) => {
      const r = riskOrder[a.risk_level] - riskOrder[b.risk_level];
      if (r !== 0) return r;
      const da = a.estimated_days_remaining ?? 9999;
      const dbDays = b.estimated_days_remaining ?? 9999;
      return da - dbDays;
    });
  });
}

/**
 * MODULE B: AI Surplus Stock Detection
 * Strictly excludes expired medicines and protects supplying hospital safety stock.
 */
export function computeSurplusDetection(options?: { hospitalId?: string | null }): SurplusAnalysisItem[] {
  const cacheKey = `surplus:${options?.hospitalId || 'all'}`;
  return getCached(cacheKey, () => {
    const allPredictions = computeStockoutPredictions({ hospitalId: null });
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(todayStr).getTime();
    const nowIso = new Date().toISOString();

    const hospCoords = new Map<string, { lat: number; lng: number }>();
    for (const h of db.prepare('SELECT id, latitude, longitude FROM hospitals').all() as any[]) {
      hospCoords.set(h.id, { lat: Number(h.latitude), lng: Number(h.longitude) });
    }

    const pendingAgainstMap = new Map<string, number>();
    for (const r of db
      .prepare(
        `SELECT supplier_hospital_id, medicine_id, SUM(requested_quantity) as qty
         FROM medicine_requests
         WHERE status IN ('Pending', 'Under Review')
         GROUP BY supplier_hospital_id, medicine_id`
      )
      .all() as any[]) {
      pendingAgainstMap.set(`${r.supplier_hospital_id}::${r.medicine_id}`, Number(r.qty));
    }

    // Valid (non-expired, >= 7 days left) inventory per hospital-medicine
    const validBatches = db
      .prepare(
        `SELECT hospital_id, medicine_id, SUM(available_quantity) as valid_qty, MIN(expiry_date) as earliest_exp
         FROM inventory
         WHERE expiry_date > ?
         GROUP BY hospital_id, medicine_id`
      )
      .all(todayStr) as any[];
    const validMap = new Map<string, { qty: number; earliest_exp: string }>();
    for (const b of validBatches) {
      validMap.set(`${b.hospital_id}::${b.medicine_id}`, { qty: Number(b.valid_qty), earliest_exp: b.earliest_exp });
    }

    const results: SurplusAnalysisItem[] = [];

    for (const pred of allPredictions) {
      if (pred.hospital_verification_status !== 'Verified') continue;
      if (options?.hospitalId && pred.hospital_id !== options.hospitalId) continue;

      const validInfo = validMap.get(pred.key);
      if (!validInfo || validInfo.qty <= 0) continue;

      const daysToExpiry = Math.ceil((new Date(validInfo.earliest_exp).getTime() - todayMs) / 86400000);
      // Never recommend transferring expired or critically near-expiry (< 7 days) stock
      if (daysToExpiry < 7) continue;

      const pendingAgainst = pendingAgainstMap.get(pred.key) || 0;
      const committedOut = pred.outgoing_confirmed_transfers;

      // Safety stock calculation: strictly protects supplying hospital's essential demand
      const safetyStock = pred.has_sufficient_history && pred.weighted_daily_consumption
        ? Math.max(
            pred.minimum_required,
            Math.ceil(pred.weighted_daily_consumption * (pred.lead_time_days + 5))
          )
        : Math.max(pred.minimum_required, Math.ceil(pred.minimum_required * 1.15));

      const estimatedRequired = pred.has_sufficient_history && pred.future_14d_requirement
        ? Math.max(safetyStock, pred.future_14d_requirement)
        : safetyStock;

      // Potential surplus = usable stock above estimated required (excluding committed outgoing)
      const potentialSurplus = Math.max(0, validInfo.qty - estimatedRequired - committedOut);
      // Confirmed transferable = strictly respects BOTH safety stock AND already-pending requests against this hospital
      const confirmedTransferable = Math.max(0, validInfo.qty - safetyStock - committedOut - pendingAgainst);

      if (potentialSurplus <= 0 && confirmedTransferable <= 0) continue;

      const supCoord = hospCoords.get(pred.hospital_id);
      const potentialReceivers = allPredictions
        .filter(
          (other) =>
            other.medicine_id === pred.medicine_id &&
            other.hospital_id !== pred.hospital_id &&
            other.hospital_verification_status === 'Verified' &&
            ['CRITICAL', 'HIGH', 'MEDIUM'].includes(other.risk_level)
        )
        .map((other) => {
          const recCoord = hospCoords.get(other.hospital_id);
          const dist =
            supCoord && recCoord
              ? haversineKm(supCoord.lat, supCoord.lng, recCoord.lat, recCoord.lng)
              : 0;
          return {
            hospital_id: other.hospital_id,
            hospital_name: other.hospital_name,
            risk_level: other.risk_level,
            current_stock: other.current_stock,
            estimated_days_remaining: other.estimated_days_remaining,
            distance_km: dist,
          };
        })
        .sort((a, b) => a.distance_km - b.distance_km);

      const isNearExpiryPriority = daysToExpiry <= 45;
      const method = pred.has_sufficient_history
        ? 'Forecasted 14-Day Demand + Lead-Time Safety Buffer'
        : 'Conservative Minimum-Reserve Safety Buffer (Insufficient History)';

      const reasoning =
        `Usable non-expired stock: ${validInfo.qty} ${pred.unit}. Safety stock protected: ${safetyStock} ${pred.unit}` +
        (committedOut > 0 ? `, committed outgoing transfers: ${committedOut} ${pred.unit}` : '') +
        (pendingAgainst > 0 ? `, pending incoming requests held: ${pendingAgainst} ${pred.unit}` : '') +
        `. Potential surplus: ${potentialSurplus} ${pred.unit}; confirmed safely transferable: ${confirmedTransferable} ${pred.unit}.` +
        (isNearExpiryPriority ? ` Near-expiry priority (${daysToExpiry} days remaining) to prevent wastage.` : '');

      results.push({
        key: pred.key,
        hospital_id: pred.hospital_id,
        hospital_name: pred.hospital_name,
        hospital_city: pred.hospital_city,
        medicine_id: pred.medicine_id,
        medicine_name: pred.medicine_name,
        category: pred.category,
        unit: pred.unit,
        available_quantity: validInfo.qty,
        estimated_required_quantity: estimatedRequired,
        safety_stock_quantity: safetyStock,
        committed_outgoing_quantity: committedOut,
        pending_requests_against_supplier: pendingAgainst,
        potential_surplus_quantity: potentialSurplus,
        confirmed_transferable_quantity: confirmedTransferable,
        earliest_expiry_date: validInfo.earliest_exp,
        days_to_expiry: daysToExpiry,
        is_near_expiry_priority: isNearExpiryPriority,
        uses_sample_data: pred.uses_sample_data,
        calculation_method: method,
        reasoning,
        potential_receivers: potentialReceivers,
        last_updated_at: nowIso,
      });
    }

    return results.sort((a, b) => {
      if (a.is_near_expiry_priority !== b.is_near_expiry_priority) {
        return a.is_near_expiry_priority ? -1 : 1;
      }
      return b.confirmed_transferable_quantity - a.confirmed_transferable_quantity;
    });
  });
}

/**
 * MODULE C: Intelligent Hospital Matching & Redistribution Engine
 * Transparent 100-point ranking across verified hospitals, strictly protecting safety stock
 * and excluding expired batches. Never auto-executes transfers.
 */
export function computeHospitalMatching(options?: {
  hospitalId?: string | null;
}): HospitalMatchRecommendation[] {
  const cacheKey = `matching:${options?.hospitalId || 'all'}`;
  return getCached(cacheKey, () => {
    const allPredictions = computeStockoutPredictions({ hospitalId: null });
    const surplusList = computeSurplusDetection({ hospitalId: null });
    const surplusByKey = new Map<string, SurplusAnalysisItem>();
    for (const s of surplusList) surplusByKey.set(s.key, s);

    const predByKey = new Map<string, StockoutPrediction>();
    for (const p of allPredictions) predByKey.set(p.key, p);

    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(todayStr).getTime();
    const nowIso = new Date().toISOString();

    const hospitals = db.prepare('SELECT * FROM hospitals WHERE verification_status = \'Verified\'').all() as any[];
    const hospMap = new Map<string, any>();
    for (const h of hospitals) hospMap.set(h.id, h);

    // Fetch best non-expired batch per (hospital_id, medicine_id)
    const nonExpiredBatches = db
      .prepare(
        `SELECT * FROM inventory
         WHERE expiry_date > ? AND available_quantity > 0
         ORDER BY expiry_date ASC`
      )
      .all(todayStr) as any[];
    const batchByKey = new Map<string, any>();
    for (const b of nonExpiredBatches) {
      const k = `${b.hospital_id}::${b.medicine_id}`;
      if (!batchByKey.has(k)) batchByKey.set(k, b);
    }

    const scoreCandidates = (
      requesterHospitalId: string,
      medicineId: string,
      neededQty: number,
      urgency: 'Routine' | 'High' | 'Critical'
    ): HospitalMatchCandidate[] => {
      const reqHosp = hospMap.get(requesterHospitalId);
      const candidates: HospitalMatchCandidate[] = [];

      for (const s of surplusList) {
        if (s.medicine_id !== medicineId || s.hospital_id === requesterHospitalId) continue;
        if (s.confirmed_transferable_quantity <= 0) continue;

        const supHosp = hospMap.get(s.hospital_id);
        const batch = batchByKey.get(s.key);
        if (!supHosp || !batch) continue;

        const daysToExpiry = Math.ceil((new Date(batch.expiry_date).getTime() - todayMs) / 86400000);
        if (daysToExpiry < 7) continue; // safety guard

        const transferable = Math.min(s.confirmed_transferable_quantity, Number(batch.available_quantity));
        if (transferable <= 0) continue;

        // 1. Availability & Fulfillment Coverage (0-30 pts)
        const coverageRatio = Math.min(1, transferable / Math.max(1, neededQty));
        const availabilityScore = Math.round(coverageRatio * 30);

        // 2. Expiry Suitability (0-25 pts) — rewards preventing wastage on usable 20-60d stock and healthy >60d stock
        let expiryScore = 15;
        if (daysToExpiry >= 20 && daysToExpiry <= 60) expiryScore = 25;
        else if (daysToExpiry > 60) expiryScore = 22;
        else if (daysToExpiry >= 14) expiryScore = 16;
        else expiryScore = 10;

        // 3. Geographic Distance & Transport Feasibility (0-20 pts)
        let distanceKm: number | null = null;
        let distanceScore = 10;
        let transport: HospitalMatchCandidate['transport_feasibility'] = 'Coordinates Unavailable';
        if (
          reqHosp?.latitude != null &&
          reqHosp?.longitude != null &&
          supHosp.latitude != null &&
          supHosp.longitude != null
        ) {
          distanceKm = haversineKm(reqHosp.latitude, reqHosp.longitude, supHosp.latitude, supHosp.longitude);
          if (distanceKm <= 5) {
            distanceScore = 20;
            transport = 'Rapid Local Courier (<5 km)';
          } else if (distanceKm <= 12) {
            distanceScore = 15;
            transport = 'Standard City Transit (5-12 km)';
          } else {
            distanceScore = Math.max(6, Math.round(14 - (distanceKm - 12) * 0.4));
            transport = 'Extended Metro Transit (>12 km)';
          }
        }

        // 4. Supplier Safety Margin Post-Transfer (0-15 pts)
        const transferAmount = Math.min(transferable, neededQty);
        const postTransferQty = s.available_quantity - transferAmount - s.committed_outgoing_quantity;
        const marginRatio = s.safety_stock_quantity > 0 ? postTransferQty / s.safety_stock_quantity : 2;
        const safetyMarginScore = marginRatio >= 1.5 ? 15 : marginRatio >= 1.15 ? 12 : 9;
        const postRisk: AiRiskLevel = marginRatio >= 1.15 ? 'LOW' : 'MEDIUM';

        // 5. Urgency Alignment Bonus (0-10 pts)
        let urgencyBonus = 5;
        if (urgency === 'Critical') {
          urgencyBonus = coverageRatio >= 1 && (distanceKm == null || distanceKm <= 8) ? 10 : 6;
        } else if (urgency === 'High') {
          urgencyBonus = coverageRatio >= 0.8 ? 8 : 5;
        }

        const totalScore = Math.min(100, availabilityScore + expiryScore + distanceScore + safetyMarginScore + urgencyBonus);

        const parts: string[] = [];
        if (coverageRatio >= 1) {
          parts.push(`has sufficient transferable stock (${transferable} ${s.unit}) to fully cover the ${neededQty} ${s.unit} need while keeping ${s.safety_stock_quantity} ${s.unit} safety stock`);
        } else {
          parts.push(`can safely fulfill ${transferable} of ${neededQty} ${s.unit} (${Math.round(coverageRatio * 100)}%) without breaching safety stock`);
        }
        if (s.is_near_expiry_priority) {
          parts.push(`prioritizes a usable near-expiry batch (${daysToExpiry} days left) to prevent wastage`);
        } else {
          parts.push(`offers a strong expiry window (${daysToExpiry} days remaining)`);
        }
        if (distanceKm != null) {
          parts.push(`is ${distanceKm} km away (${transport.split(' (')[0].toLowerCase()})`);
        }

        candidates.push({
          supplier_hospital_id: s.hospital_id,
          supplier_hospital_name: s.hospital_name,
          supplier_city: s.hospital_city,
          supplier_phone: supHosp.phone,
          supplier_contact: supHosp.contact_person,
          source_inventory_id: batch.id,
          batch_number: batch.batch_number,
          expiry_date: batch.expiry_date,
          days_to_expiry: daysToExpiry,
          available_quantity: s.available_quantity,
          safety_stock_quantity: s.safety_stock_quantity,
          transferable_quantity: transferable,
          distance_km: distanceKm,
          transport_feasibility: transport,
          supplier_post_transfer_risk: postRisk,
          score: totalScore,
          score_breakdown: {
            availability_score: availabilityScore,
            expiry_score: expiryScore,
            distance_score: distanceScore,
            safety_margin_score: safetyMarginScore,
            urgency_bonus: urgencyBonus,
          },
          explanation: `${s.hospital_name} is recommended because it ${parts.join(', ')}.`,
        });
      }

      return candidates.sort((a, b) => b.score - a.score);
    };

    const recommendations: HospitalMatchRecommendation[] = [];
    const seenPairs = new Set<string>();

    // 1. Match active Pending / Under Review requests first
    const openReqs = db
      .prepare(
        `SELECT r.*, rh.name as requester_name, m.name as medicine_name, m.category, m.unit
         FROM medicine_requests r
         JOIN hospitals rh ON rh.id = r.requester_hospital_id
         JOIN medicines m ON m.id = r.medicine_id
         WHERE r.status IN ('Pending', 'Under Review')
         ORDER BY CASE r.urgency WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 ELSE 2 END, r.created_at DESC`
      )
      .all() as any[];

    for (const req of openReqs) {
      if (options?.hospitalId && req.requester_hospital_id !== options.hospitalId && req.supplier_hospital_id !== options.hospitalId) {
        continue;
      }
      const pred = predByKey.get(`${req.requester_hospital_id}::${req.medicine_id}`);
      const candidates = scoreCandidates(
        req.requester_hospital_id,
        req.medicine_id,
        Number(req.requested_quantity),
        req.urgency
      );
      if (candidates.length === 0) continue;

      seenPairs.add(`${req.requester_hospital_id}::${req.medicine_id}`);
      recommendations.push({
        match_id: `MATCH-${req.id}`,
        context_type: 'pending_request',
        request_id: req.id,
        urgency: req.urgency,
        requesting_hospital_id: req.requester_hospital_id,
        requesting_hospital_name: req.requester_name,
        medicine_id: req.medicine_id,
        medicine_name: req.medicine_name,
        category: req.category,
        unit: req.unit,
        needed_quantity: Number(req.requested_quantity),
        requester_risk_level: pred?.risk_level || 'HIGH',
        requester_days_remaining: pred?.estimated_days_remaining ?? null,
        candidates,
        requires_human_approval: true,
        last_updated_at: nowIso,
      });
    }

    // 2. Proactive matches for CRITICAL and HIGH risk shortages
    for (const pred of allPredictions) {
      if (pred.hospital_verification_status !== 'Verified') continue;
      if (!['CRITICAL', 'HIGH'].includes(pred.risk_level)) continue;
      if (options?.hospitalId && pred.hospital_id !== options.hospitalId) continue;
      if (seenPairs.has(pred.key)) continue;

      const targetRequirement = pred.future_14d_requirement
        ? Math.max(pred.minimum_required, pred.future_14d_requirement)
        : Math.ceil(pred.minimum_required * 1.25);
      const neededQty = Math.max(20, targetRequirement - pred.net_projected_stock);
      const urgency: 'Critical' | 'High' = pred.risk_level === 'CRITICAL' ? 'Critical' : 'High';

      const candidates = scoreCandidates(pred.hospital_id, pred.medicine_id, neededQty, urgency);
      if (candidates.length === 0) continue;

      recommendations.push({
        match_id: `MATCH-${pred.hospital_id}-${pred.medicine_id}`,
        context_type: 'stockout_risk',
        request_id: null,
        urgency,
        requesting_hospital_id: pred.hospital_id,
        requesting_hospital_name: pred.hospital_name,
        medicine_id: pred.medicine_id,
        medicine_name: pred.medicine_name,
        category: pred.category,
        unit: pred.unit,
        needed_quantity: neededQty,
        requester_risk_level: pred.risk_level,
        requester_days_remaining: pred.estimated_days_remaining,
        candidates,
        requires_human_approval: true,
        last_updated_at: nowIso,
      });
    }

    return recommendations;
  });
}

/**
 * Generates historical consumption + 7-day demand projection series for charting.
 */
export function computeConsumptionAndForecastCharts(options?: {
  hospitalId?: string | null;
  medicineId?: string | null;
  lookbackDays?: number;
}) {
  const lookbackDays = Math.min(90, Math.max(7, options?.lookbackDays || 30));
  const todayStr = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(new Date(todayStr).getTime() - lookbackDays * 86400000).toISOString().slice(0, 10);

  let sql = `
    SELECT d.record_date as date, SUM(d.quantity_consumed) as consumed,
           GROUP_CONCAT(DISTINCT d.source) as sources
    FROM daily_consumption_records d
    WHERE d.record_date >= ?
  `;
  const params: any[] = [cutoff];
  if (options?.hospitalId) {
    sql += ' AND d.hospital_id = ?';
    params.push(options.hospitalId);
  }
  if (options?.medicineId) {
    sql += ' AND d.medicine_id = ?';
    params.push(options.medicineId);
  }
  sql += ' GROUP BY d.record_date ORDER BY d.record_date ASC';

  const trendRows = db.prepare(sql).all(...params) as any[];

  const predictions = computeStockoutPredictions({
    hospitalId: options?.hospitalId || null,
    lookbackDays,
  }).filter((p) => !options?.medicineId || p.medicine_id === options.medicineId);

  // Demand forecast bar data (top medicines with sufficient history)
  const demandForecasts = predictions
    .filter((p) => p.has_sufficient_history && p.future_7d_requirement != null)
    .slice(0, 8)
    .map((p) => ({
      label: `${p.medicine_name.split(' ')[0]} (${p.hospital_name.split(' ')[0]})`,
      medicine_name: p.medicine_name,
      hospital_name: p.hospital_name,
      current_stock: p.current_stock,
      projected_7d_demand: p.future_7d_requirement || 0,
      projected_14d_demand: p.future_14d_requirement || 0,
    }));

  return {
    consumptionTrend: trendRows.map((r) => ({
      date: r.date,
      consumed: Math.round(Number(r.consumed) * 10) / 10,
      includesSample: String(r.sources || '').includes('sample_baseline'),
    })),
    demandForecasts,
  };
}

/**
 * Persists a point-in-time insight audit snapshot to ai_insights_history.
 */
export function recordAiInsightSnapshot(params: {
  scopeHospitalId?: string | null;
  module: 'stockout_prediction' | 'surplus_detection' | 'hospital_matching';
  medicineId?: string | null;
  hospitalId?: string | null;
  riskLevel?: string | null;
  method: string;
  summary: string;
  payload: unknown;
  createdById?: string | null;
}): void {
  db.prepare(
    `INSERT INTO ai_insights_history (
      id, scope_hospital_id, module, medicine_id, hospital_id, risk_level,
      method, summary, payload_json, created_by_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('AII'),
    params.scopeHospitalId || null,
    params.module,
    params.medicineId || null,
    params.hospitalId || null,
    params.riskLevel || null,
    params.method,
    params.summary,
    JSON.stringify(params.payload),
    params.createdById || null,
    new Date().toISOString()
  );
}
