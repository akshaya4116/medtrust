import { GoogleGenAI } from '@google/genai';
import { db } from './db.ts';
import {
  computeStockoutPredictions,
  computeSurplusDetection,
  computeHospitalMatching,
} from './ai-engine.ts';
import type { AuthUser } from './routes.ts';
import { hasAdminPermission } from './routes.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';

export interface AssistantGroundingMeta {
  model: string;
  scope: string;
  hospitalScopeName: string | null;
  recordsAnalyzed: {
    predictionsCount: number;
    surplusCount: number;
    matchingCount: number;
    pendingRequestsCount: number;
    activeTransfersCount: number;
  };
  usesSampleHistory: boolean;
  generatedAt: string;
}

export interface AssistantReplyResult {
  reply: string;
  grounding: AssistantGroundingMeta;
}

/**
 * Checks whether GEMINI_API_KEY is configured on the server without ever exposing its value.
 */
export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' && key.trim().length > 0 && key.trim() !== 'MY_GEMINI_API_KEY';
}

/**
 * Retrieves ONLY the database records the authenticated user is permitted to see,
 * enforcing strict hospital-level isolation and admin granular permissions.
 */
function buildPermissionScopedContext(user: AuthUser): {
  contextPayload: Record<string, unknown>;
  meta: AssistantGroundingMeta;
} {
  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);

  // Compliance reviewers do not have access to private hospital inventory or forecasts
  if (user.role === 'reviewer') {
    const hospCounts = db
      .prepare(
        `SELECT verification_status, COUNT(*) as count
         FROM hospitals
         GROUP BY verification_status`
      )
      .all() as any[];

    const verifiedHospitals = db
      .prepare(
        `SELECT id, name, city, state, beds, verification_status
         FROM hospitals
         WHERE verification_status = 'Verified'
         ORDER BY name ASC`
      )
      .all() as any[];

    const pendingApps = db
      .prepare(
        `SELECT id, name, city, verification_status, created_at
         FROM hospitals
         WHERE verification_status IN ('Pending', 'Under Review', 'Additional Docs Required')
         ORDER BY created_at DESC`
      )
      .all() as any[];

    return {
      contextPayload: {
        user_role: 'reviewer',
        access_scope: 'Hospital compliance verification & verified network overview only (private hospital inventory is restricted for reviewers).',
        hospital_verification_summary: hospCounts,
        verified_hospitals: verifiedHospitals,
        pending_applications: pendingApps,
      },
      meta: {
        model: GEMINI_MODEL,
        scope: 'Compliance Reviewer (Verification Network Only)',
        hospitalScopeName: null,
        recordsAnalyzed: {
          predictionsCount: 0,
          surplusCount: 0,
          matchingCount: 0,
          pendingRequestsCount: 0,
          activeTransfersCount: 0,
        },
        usesSampleHistory: false,
        generatedAt: nowIso,
      },
    };
  }

  const isHospitalScoped = user.role === 'hospital' || user.role === 'pharmacist';
  const scopeHospitalId = isHospitalScoped ? user.hospital_id : null;

  const canViewInventory = isHospitalScoped || hasAdminPermission(user, 'view_inventory');
  const canViewRequests = isHospitalScoped || hasAdminPermission(user, 'view_requests');
  const canViewTransfers = isHospitalScoped || hasAdminPermission(user, 'manage_transfers');

  const predictions = canViewInventory
    ? computeStockoutPredictions({ hospitalId: scopeHospitalId, lookbackDays: 30 })
    : [];

  // Surplus across verified network is intentionally visible for redistribution planning
  const networkSurplus = canViewInventory
    ? computeSurplusDetection({ hospitalId: null })
    : [];

  // Matching scoped to the user's hospital (or full network for authorized admin)
  const matching = canViewInventory
    ? computeHospitalMatching({ hospitalId: scopeHospitalId })
    : [];

  // Expired / near-expiry batches within scope
  const expiryRows = canViewInventory
    ? ((scopeHospitalId
        ? db
            .prepare(
              `SELECT i.id, h.name as hospital_name, m.name as medicine_name, m.unit,
                      i.batch_number, i.available_quantity, i.expiry_date
               FROM inventory i
               JOIN hospitals h ON h.id = i.hospital_id
               JOIN medicines m ON m.id = i.medicine_id
               WHERE i.hospital_id = ?
                 AND i.expiry_date <= date(?, '+45 days')
               ORDER BY i.expiry_date ASC`
            )
            .all(scopeHospitalId, todayStr)
        : db
            .prepare(
              `SELECT i.id, h.name as hospital_name, m.name as medicine_name, m.unit,
                      i.batch_number, i.available_quantity, i.expiry_date
               FROM inventory i
               JOIN hospitals h ON h.id = i.hospital_id
               JOIN medicines m ON m.id = i.medicine_id
               WHERE i.expiry_date <= date(?, '+45 days')
               ORDER BY i.expiry_date ASC`
            )
            .all(todayStr)) as any[])
    : [];

  const pendingRequests = canViewRequests
    ? ((scopeHospitalId
        ? db
            .prepare(
              `SELECT r.id, rh.name as requester_hospital, sh.name as supplier_hospital,
                      m.name as medicine_name, m.unit, r.requested_quantity, r.urgency, r.status, r.created_at
               FROM medicine_requests r
               JOIN hospitals rh ON rh.id = r.requester_hospital_id
               JOIN hospitals sh ON sh.id = r.supplier_hospital_id
               JOIN medicines m ON m.id = r.medicine_id
               WHERE (r.requester_hospital_id = ? OR r.supplier_hospital_id = ?)
                 AND r.status IN ('Pending', 'Under Review', 'Accepted', 'Partially Accepted')
               ORDER BY r.created_at DESC
               LIMIT 25`
            )
            .all(scopeHospitalId, scopeHospitalId)
        : db
            .prepare(
              `SELECT r.id, rh.name as requester_hospital, sh.name as supplier_hospital,
                      m.name as medicine_name, m.unit, r.requested_quantity, r.urgency, r.status, r.created_at
               FROM medicine_requests r
               JOIN hospitals rh ON rh.id = r.requester_hospital_id
               JOIN hospitals sh ON sh.id = r.supplier_hospital_id
               JOIN medicines m ON m.id = r.medicine_id
               WHERE r.status IN ('Pending', 'Under Review', 'Accepted', 'Partially Accepted')
               ORDER BY r.created_at DESC
               LIMIT 30`
            )
            .all()) as any[])
    : [];

  const activeTransfers = canViewTransfers
    ? ((scopeHospitalId
        ? db
            .prepare(
              `SELECT t.id, sh.name as sender_hospital, rh.name as receiver_hospital,
                      m.name as medicine_name, m.unit, t.quantity, t.status, t.expiry_date, t.updated_at
               FROM transfers t
               JOIN hospitals sh ON sh.id = t.sender_hospital_id
               JOIN hospitals rh ON rh.id = t.receiver_hospital_id
               JOIN medicines m ON m.id = t.medicine_id
               WHERE (t.sender_hospital_id = ? OR t.receiver_hospital_id = ?)
               ORDER BY t.updated_at DESC
               LIMIT 20`
            )
            .all(scopeHospitalId, scopeHospitalId)
        : db
            .prepare(
              `SELECT t.id, sh.name as sender_hospital, rh.name as receiver_hospital,
                      m.name as medicine_name, m.unit, t.quantity, t.status, t.expiry_date, t.updated_at
               FROM transfers t
               JOIN hospitals sh ON sh.id = t.sender_hospital_id
               JOIN hospitals rh ON rh.id = t.receiver_hospital_id
               JOIN medicines m ON m.id = t.medicine_id
               ORDER BY t.updated_at DESC
               LIMIT 25`
            )
            .all()) as any[])
    : [];

  const compactPredictions = predictions.map((p) => ({
    hospital: p.hospital_name,
    medicine: p.medicine_name,
    category: p.category,
    unit: p.unit,
    current_usable_stock: p.current_stock,
    expired_stock: p.expired_stock,
    minimum_required: p.minimum_required,
    incoming_confirmed_transfers: p.incoming_confirmed_transfers,
    outgoing_confirmed_transfers: p.outgoing_confirmed_transfers,
    net_projected_stock: p.net_projected_stock,
    has_sufficient_history: p.has_sufficient_history,
    historical_days_count: p.historical_days_count,
    uses_sample_history: p.uses_sample_data,
    weighted_daily_consumption: p.weighted_daily_consumption,
    consumption_trend: p.consumption_trend,
    estimated_days_remaining: p.estimated_days_remaining,
    estimated_stockout_date: p.estimated_stockout_date,
    risk_level: p.risk_level,
    calculation_method: p.calculation_method,
    recommended_action: p.recommended_action,
  }));

  const compactSurplus = networkSurplus.map((s) => ({
    hospital: s.hospital_name,
    medicine: s.medicine_name,
    unit: s.unit,
    available_quantity: s.available_quantity,
    safety_stock_protected: s.safety_stock_quantity,
    potential_surplus_quantity: s.potential_surplus_quantity,
    confirmed_transferable_quantity: s.confirmed_transferable_quantity,
    earliest_expiry_date: s.earliest_expiry_date,
    days_to_expiry: s.days_to_expiry,
    is_near_expiry_priority: s.is_near_expiry_priority,
  }));

  const compactMatching = matching.slice(0, 12).map((m) => ({
    context: m.context_type,
    request_id: m.request_id,
    urgency: m.urgency,
    requesting_hospital: m.requesting_hospital_name,
    medicine: m.medicine_name,
    unit: m.unit,
    needed_quantity: m.needed_quantity,
    requester_risk_level: m.requester_risk_level,
    top_candidates: m.candidates.slice(0, 3).map((c) => ({
      supplier_hospital: c.supplier_hospital_name,
      score_out_of_100: c.score,
      transferable_quantity: c.transferable_quantity,
      safety_stock_kept: c.safety_stock_quantity,
      distance_km: c.distance_km,
      days_to_expiry: c.days_to_expiry,
      explanation: c.explanation,
    })),
  }));

  const usesSampleHistory = predictions.some((p) => p.uses_sample_data);

  return {
    contextPayload: {
      as_of_date: todayStr,
      user_role: user.role,
      user_hospital: user.hospital_name || 'Network-wide Administrator',
      access_boundary: isHospitalScoped
        ? `Private inventory forecasts are strictly scoped to ${user.hospital_name}. Verified network surplus and transfer recommendations are visible for authorized redistribution planning.`
        : 'Network-wide view subject to administrator permissions.',
      summary_counts: {
        total_analyzed_medicines: predictions.length,
        critical_risk_count: predictions.filter((p) => p.risk_level === 'CRITICAL').length,
        high_risk_count: predictions.filter((p) => p.risk_level === 'HIGH').length,
        medium_risk_count: predictions.filter((p) => p.risk_level === 'MEDIUM').length,
        low_risk_count: predictions.filter((p) => p.risk_level === 'LOW').length,
        insufficient_history_count: predictions.filter((p) => !p.has_sufficient_history).length,
        verified_surplus_items: networkSurplus.length,
        redistribution_opportunities: matching.length,
      },
      stockout_predictions: compactPredictions,
      verified_network_surplus: compactSurplus,
      hospital_matching_recommendations: compactMatching,
      expired_and_near_expiry_batches: expiryRows,
      active_medicine_requests: pendingRequests,
      recent_transfers: activeTransfers,
    },
    meta: {
      model: GEMINI_MODEL,
      scope: isHospitalScoped
        ? `${user.hospital_name || 'Hospital'} + Verified Network Surplus`
        : 'Network-wide Authorized Admin Scope',
      hospitalScopeName: user.hospital_name || null,
      recordsAnalyzed: {
        predictionsCount: predictions.length,
        surplusCount: networkSurplus.length,
        matchingCount: matching.length,
        pendingRequestsCount: pendingRequests.length,
        activeTransfersCount: activeTransfers.length,
      },
      usesSampleHistory,
      generatedAt: nowIso,
    },
  };
}

/**
 * Generates a real, grounded MedTrust AI Assistant response via Gemini on the server.
 * Retries transient 5xx responses with exponential backoff; never fabricates responses on error.
 */
export async function generateGroundedAssistantReply(params: {
  user: AuthUser;
  message: string;
  recentHistory: { role: string; message: string }[];
}): Promise<AssistantReplyResult> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'MedTrust AI Assistant is currently unavailable because GEMINI_API_KEY is not configured on the server. Deterministic forecasting, surplus detection, and matching remain fully operational.'
    );
  }

  const { contextPayload, meta } = buildPermissionScopedContext(params.user);

  const systemInstruction = [
    'You are the MedTrust AI Inventory Intelligence Assistant for hospital pharmacists, hospital coordinators, and healthcare supply-chain administrators.',
    'STRICT GROUNDING RULES:',
    '1. Answer ONLY using the verified live MedTrust database snapshot provided in the JSON context below.',
    '2. Cite exact hospital names, medicine names, batch quantities, days remaining, expiry dates, and match scores from the JSON context.',
    '3. NEVER invent hospitals, medicines, stock numbers, transfer statuses, or historical consumption figures.',
    '4. If a medicine has has_sufficient_history = false, explicitly note that statistical consumption history is insufficient (<3 recorded days) and that its risk status comes from deterministic stock-vs-minimum checks.',
    '5. If any records have uses_sample_history = true, clearly mention that clearly labelled sample historical test series are active for those items.',
    '6. If the user asks for data outside their access boundary or absent from the JSON snapshot, clearly state that the data is not available within their authorized MedTrust scope.',
    '7. NEVER recommend transferring expired stock, NEVER claim to automatically approve or execute a transfer (all transfers require authorized human approval), and NEVER give patient clinical diagnosis or prescribing advice.',
    '8. Keep responses crisp, structured with clear headings or bullet points, and immediately actionable for hospital inventory managers.',
    '',
    'LIVE AUTHORIZED MEDTRUST DATABASE CONTEXT (JSON):',
    JSON.stringify(contextPayload),
  ].join('\n');

  const historyLines = params.recentHistory
    .slice(-6)
    .map((h) => `${h.role === 'assistant' ? 'Assistant' : 'User'}: ${h.message}`)
    .join('\n');

  const prompt = historyLines
    ? `Recent conversation:\n${historyLines}\n\nCurrent user question:\n${params.message}`
    : params.message;

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
        },
      });
      const text = (response.text || '').trim();
      if (!text) {
        throw new Error('Gemini returned an empty response. Please try rephrasing your question.');
      }
      return {
        reply: text,
        grounding: meta,
      };
    } catch (err: any) {
      lastError = err;
      const status = Number(err?.status || err?.code || 0);
      const isTransient = status === 429 || status >= 500;
      if (isTransient && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
        continue;
      }
      break;
    }
  }

  const rawMsg = (lastError as any)?.message ? String((lastError as any).message) : 'Unknown Gemini API error';
  // Sanitize error message so no API key or internal header can ever leak
  const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z\-_]+/g, '[REDACTED]');
  throw new Error(`Gemini AI service could not complete the request (${safeMsg}). Core MedTrust modules remain unaffected.`);
}
