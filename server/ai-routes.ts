import express from 'express';
import type { Response } from 'express';
import { db, generateId } from './db.ts';
import {
  recordConsumptionEntry,
  loadLabelledSampleConsumptionHistory,
  captureDailyInventorySnapshots,
} from './ai-db.ts';
import {
  computeStockoutPredictions,
  computeSurplusDetection,
  computeHospitalMatching,
  computeConsumptionAndForecastCharts,
  recordAiInsightSnapshot,
  invalidateAiCache,
} from './ai-engine.ts';
import {
  generateGroundedAssistantReply,
  isGeminiConfigured,
} from './ai-gemini.ts';
import {
  requireAuth,
  hasAdminPermission,
  logActivity,
  broadcastEvent,
} from './routes.ts';
import type { AuthedRequest, AuthUser } from './routes.ts';

function canAccessAiInventory(user: AuthUser): boolean {
  if (user.role === 'hospital' || user.role === 'pharmacist') return Boolean(user.hospital_id);
  if (user.role === 'admin') {
    return hasAdminPermission(user, 'view_inventory') || hasAdminPermission(user, 'dashboard_access');
  }
  return false; // Reviewers are restricted from private hospital inventory & stockout intelligence
}

function resolveAuthorizedHospitalScope(
  user: AuthUser,
  requestedHospitalId: string | null
): { ok: true; hospitalId: string | null } | { ok: false; status: number; error: string } {
  if (!canAccessAiInventory(user)) {
    return {
      ok: false,
      status: 403,
      error: 'Your role or permissions do not grant access to hospital inventory intelligence.',
    };
  }
  if (user.role === 'hospital' || user.role === 'pharmacist') {
    if (requestedHospitalId && requestedHospitalId !== 'all' && requestedHospitalId !== user.hospital_id) {
      return {
        ok: false,
        status: 403,
        error: 'Access denied: you cannot view private stockout forecasts for another hospital.',
      };
    }
    return { ok: true, hospitalId: user.hospital_id };
  }
  return {
    ok: true,
    hospitalId: requestedHospitalId && requestedHospitalId !== 'all' ? requestedHospitalId : null,
  };
}

export function createAiRouter() {
  const router = express.Router();

  // --- Metadata for Filters & Safe Server Configuration Status ---
  router.get('/meta', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!canAccessAiInventory(user)) {
      res.status(403).json({ error: 'Not authorized to access MedTrust AI Intelligence.' });
      return;
    }

    const hospitals =
      user.role === 'admin'
        ? (db.prepare('SELECT id, name, city, verification_status FROM hospitals ORDER BY name ASC').all() as any[])
        : (db
            .prepare('SELECT id, name, city, verification_status FROM hospitals WHERE id = ?')
            .all(user.hospital_id) as any[]);

    const medicines = db
      .prepare('SELECT id, name, category, unit FROM medicines ORDER BY name ASC')
      .all() as any[];

    const sampleCountRow = db
      .prepare(`SELECT COUNT(*) as c FROM daily_consumption_records WHERE source = 'sample_baseline'`)
      .get() as any;

    const realCountRow = db
      .prepare(`SELECT COUNT(*) as c FROM daily_consumption_records WHERE source != 'sample_baseline'`)
      .get() as any;

    res.json({
      hospitals,
      medicines,
      geminiConfigured: isGeminiConfigured(),
      geminiModel: 'gemini-4-hydrogen',
      hasSampleConsumptionData: Number(sampleCountRow?.c || 0) > 0,
      sampleRecordsCount: Number(sampleCountRow?.c || 0),
      realConsumptionRecordsCount: Number(realCountRow?.c || 0),
    });
  });

  // --- AI Overview: KPIs + Real-Data Charts ---
  router.get('/overview', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const reqHospital = req.query.hospital_id ? String(req.query.hospital_id).trim() : null;
    const reqMedicine = req.query.medicine_id ? String(req.query.medicine_id).trim() : null;
    const lookbackDays = Math.min(90, Math.max(7, Number(req.query.days) || 30));

    const scope = resolveAuthorizedHospitalScope(user, reqHospital);
    if (!scope.ok) {
      res.status(scope.status).json({ error: scope.error });
      return;
    }

    const predictionsAll = computeStockoutPredictions({
      hospitalId: scope.hospitalId,
      lookbackDays,
    });
    const predictions = reqMedicine && reqMedicine !== 'all'
      ? predictionsAll.filter((p) => p.medicine_id === reqMedicine)
      : predictionsAll;

    // Surplus across verified network (filtered by medicine if chosen; by hospital if admin selected one)
    const surplusRaw = computeSurplusDetection({
      hospitalId: user.role === 'admin' ? scope.hospitalId : null,
    });
    const surplus = reqMedicine && reqMedicine !== 'all'
      ? surplusRaw.filter((s) => s.medicine_id === reqMedicine)
      : surplusRaw;

    const matchingRaw = computeHospitalMatching({
      hospitalId: scope.hospitalId,
    });
    const matching = reqMedicine && reqMedicine !== 'all'
      ? matchingRaw.filter((m) => m.medicine_id === reqMedicine)
      : matchingRaw;

    const riskDistribution = [
      { risk: 'CRITICAL', label: 'Critical', count: predictions.filter((p) => p.risk_level === 'CRITICAL').length, color: '#DC2626' },
      { risk: 'HIGH', label: 'High', count: predictions.filter((p) => p.risk_level === 'HIGH').length, color: '#EA580C' },
      { risk: 'MEDIUM', label: 'Medium', count: predictions.filter((p) => p.risk_level === 'MEDIUM').length, color: '#D97706' },
      { risk: 'LOW', label: 'Low', count: predictions.filter((p) => p.risk_level === 'LOW').length, color: '#1E6B57' },
    ];

    const charts = computeConsumptionAndForecastCharts({
      hospitalId: scope.hospitalId,
      medicineId: reqMedicine && reqMedicine !== 'all' ? reqMedicine : null,
      lookbackDays,
    });

    const surplusChart = surplus.slice(0, 8).map((s) => ({
      label: `${s.medicine_name.split(' ')[0]} (${s.hospital_name.split(' ')[0]})`,
      medicine_name: s.medicine_name,
      hospital_name: s.hospital_name,
      potential_surplus: s.potential_surplus_quantity,
      confirmed_transferable: s.confirmed_transferable_quantity,
      safety_stock: s.safety_stock_quantity,
      is_near_expiry: s.is_near_expiry_priority,
    }));

    const insufficientCount = predictions.filter((p) => !p.has_sufficient_history).length;
    const sampleBackedCount = predictions.filter((p) => p.uses_sample_data).length;

    res.json({
      kpis: {
        totalMedicinesAnalysed: predictions.length,
        highRiskCount: predictions.filter((p) => p.risk_level === 'HIGH').length,
        criticalAlertsCount: predictions.filter((p) => p.risk_level === 'CRITICAL').length,
        potentialSurplusCount: surplus.filter((s) => s.confirmed_transferable_quantity > 0 || s.potential_surplus_quantity > 0).length,
        redistributionOpportunitiesCount: matching.length,
        insufficientHistoryCount: insufficientCount,
        sampleBackedCount,
      },
      charts: {
        riskDistribution,
        consumptionTrend: charts.consumptionTrend,
        demandForecasts: charts.demandForecasts,
        surplusDistribution: surplusChart,
      },
      lastUpdatedAt: new Date().toISOString(),
    });
  });

  // --- Module A: Paginated & Filterable Stockout Predictions ---
  router.get('/predictions', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const reqHospital = req.query.hospital_id ? String(req.query.hospital_id).trim() : null;
    const reqMedicine = req.query.medicine_id ? String(req.query.medicine_id).trim() : null;
    const reqRisk = req.query.risk_level ? String(req.query.risk_level).trim().toUpperCase() : null;
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const lookbackDays = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(5, Number(req.query.pageSize) || 10));

    const scope = resolveAuthorizedHospitalScope(user, reqHospital);
    if (!scope.ok) {
      res.status(scope.status).json({ error: scope.error });
      return;
    }

    let list = computeStockoutPredictions({
      hospitalId: scope.hospitalId,
      lookbackDays,
    });

    if (reqMedicine && reqMedicine !== 'all') {
      list = list.filter((p) => p.medicine_id === reqMedicine);
    }
    if (reqRisk && ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(reqRisk)) {
      list = list.filter((p) => p.risk_level === reqRisk);
    }
    if (search) {
      list = list.filter(
        (p) =>
          p.medicine_name.toLowerCase().includes(search) ||
          p.hospital_name.toLowerCase().includes(search) ||
          p.category.toLowerCase().includes(search)
      );
    }

    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = list.slice(start, start + pageSize);

    res.json({
      items,
      pagination: {
        page: safePage,
        pageSize,
        total,
        totalPages,
      },
      lastUpdatedAt: new Date().toISOString(),
    });
  });

  // --- Module A Detail: Specific Medicine Daily Consumption & 7-Day Stock Projection ---
  router.get('/forecasts/:medicineId', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const medicineId = String(req.params.medicineId || '').trim();
    const reqHospital = req.query.hospital_id ? String(req.query.hospital_id).trim() : null;
    const lookbackDays = Math.min(90, Math.max(7, Number(req.query.days) || 30));

    const scope = resolveAuthorizedHospitalScope(user, reqHospital);
    if (!scope.ok) {
      res.status(scope.status).json({ error: scope.error });
      return;
    }

    const predictions = computeStockoutPredictions({
      hospitalId: scope.hospitalId,
      lookbackDays,
    }).filter((p) => p.medicine_id === medicineId);

    const target = predictions[0] || null;
    if (!target) {
      res.status(404).json({ error: 'No inventory record found for the selected medicine in your authorized scope.' });
      return;
    }

    const cutoff = new Date(Date.now() - lookbackDays * 86400000).toISOString().slice(0, 10);
    const history = db
      .prepare(
        `SELECT record_date as date, SUM(quantity_consumed) as quantity_consumed,
                GROUP_CONCAT(DISTINCT source) as sources
         FROM daily_consumption_records
         WHERE hospital_id = ? AND medicine_id = ? AND record_date >= ?
         GROUP BY record_date
         ORDER BY record_date ASC`
      )
      .all(target.hospital_id, target.medicine_id, cutoff) as any[];

    const projectedTrajectory: { day: string; projectedStock: number }[] = [];
    if (target.has_sufficient_history && target.weighted_daily_consumption != null) {
      const dailyRate = Math.max(
        0.5,
        target.weighted_daily_consumption + (target.trend_slope_per_day && target.trend_slope_per_day > 0 ? target.trend_slope_per_day * 1.5 : 0)
      );
      for (let d = 0; d <= 7; d++) {
        const dt = new Date();
        dt.setDate(dt.getDate() + d);
        projectedTrajectory.push({
          day: dt.toISOString().slice(0, 10),
          projectedStock: Math.max(0, Math.round(target.net_projected_stock - dailyRate * d)),
        });
      }
    }

    res.json({
      prediction: target,
      dailyHistory: history.map((h) => ({
        date: h.date,
        quantity_consumed: Number(h.quantity_consumed),
        sources: String(h.sources || '').split(',').filter(Boolean),
      })),
      projectedTrajectory,
    });
  });

  // --- Module B: AI Surplus Stock Detection ---
  router.get('/surplus', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!canAccessAiInventory(user)) {
      res.status(403).json({ error: 'Not authorized to view surplus analysis.' });
      return;
    }

    const reqHospital = req.query.hospital_id ? String(req.query.hospital_id).trim() : null;
    const reqMedicine = req.query.medicine_id ? String(req.query.medicine_id).trim() : null;
    const nearExpiryOnly = req.query.near_expiry_only === 'true';

    let items = computeSurplusDetection({
      hospitalId: reqHospital && reqHospital !== 'all' ? reqHospital : null,
    });

    if (reqMedicine && reqMedicine !== 'all') {
      items = items.filter((s) => s.medicine_id === reqMedicine);
    }
    if (nearExpiryOnly) {
      items = items.filter((s) => s.is_near_expiry_priority);
    }

    res.json({
      items,
      totalConfirmedTransferableUnits: items.reduce((s, x) => s + x.confirmed_transferable_quantity, 0),
      lastUpdatedAt: new Date().toISOString(),
    });
  });

  // --- Module C: Intelligent Hospital Matching & Redistribution ---
  router.get('/matching', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const reqHospital = req.query.hospital_id ? String(req.query.hospital_id).trim() : null;
    const reqMedicine = req.query.medicine_id ? String(req.query.medicine_id).trim() : null;

    const scope = resolveAuthorizedHospitalScope(user, reqHospital);
    if (!scope.ok) {
      res.status(scope.status).json({ error: scope.error });
      return;
    }

    let items = computeHospitalMatching({
      hospitalId: scope.hospitalId,
    });
    if (reqMedicine && reqMedicine !== 'all') {
      items = items.filter((m) => m.medicine_id === reqMedicine);
    }

    res.json({
      items,
      requiresHumanApproval: true,
      lastUpdatedAt: new Date().toISOString(),
    });
  });

  // --- Log Real Daily Consumption Entry (Builds Authentic Forecasting History) ---
  router.post('/consumption', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_inventory');
    const isHospitalStaff = user.role === 'hospital' || user.role === 'pharmacist';
    if (!isAdminEdit && !isHospitalStaff) {
      res.status(403).json({ error: 'Not authorized to record daily consumption.' });
      return;
    }

    const body = req.body || {};
    const requestedHospitalId = body.hospital_id ? String(body.hospital_id).trim() : '';
    if (!isAdminEdit && requestedHospitalId && requestedHospitalId !== user.hospital_id) {
      res.status(403).json({ error: 'You can only log consumption for your own hospital.' });
      return;
    }
    const targetHospitalId = isAdminEdit
      ? requestedHospitalId
      : String(user.hospital_id || '');
    const medicineId = String(body.medicine_id || '').trim();
    const recordDate = String(body.record_date || new Date().toISOString().slice(0, 10)).trim();
    const qty = Number(body.quantity_consumed);
    const notes = body.notes ? String(body.notes).trim().slice(0, 300) : 'Manual daily consumption entry';

    if (!targetHospitalId || !medicineId) {
      res.status(400).json({ error: 'Hospital and medicine are required.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate) || isNaN(Date.parse(recordDate))) {
      res.status(400).json({ error: 'Invalid record date (expected YYYY-MM-DD).' });
      return;
    }
    if (!Number.isFinite(qty) || qty < 0 || qty > 100000) {
      res.status(400).json({ error: 'Quantity consumed must be a valid non-negative number.' });
      return;
    }

    const inv = db
      .prepare('SELECT id, available_quantity FROM inventory WHERE hospital_id = ? AND medicine_id = ? LIMIT 1')
      .get(targetHospitalId, medicineId) as any;

    const med = db.prepare('SELECT name, unit FROM medicines WHERE id = ?').get(medicineId) as any;
    if (!med) {
      res.status(404).json({ error: 'Medicine not found.' });
      return;
    }

    recordConsumptionEntry({
      hospitalId: targetHospitalId,
      medicineId,
      inventoryId: inv?.id || null,
      recordDate,
      quantityConsumed: qty,
      closingStock: inv ? Number(inv.available_quantity) : null,
      source: 'manual_log',
      notes,
      recordedByName: user.full_name,
    });
    captureDailyInventorySnapshots();
    invalidateAiCache();

    logActivity(
      user,
      'Logged Daily Consumption',
      'AI Forecasting',
      medicineId,
      `Logged ${qty} ${med.unit} consumed for ${med.name} on ${recordDate}.`
    );
    broadcastEvent('ai_updated', { hospitalId: targetHospitalId, medicineId });

    res.status(201).json({ ok: true, message: `Recorded ${qty} ${med.unit} consumption for ${med.name} on ${recordDate}.` });
  });

  // --- Opt-In Clearly Labelled Sample Historical Test Series Loader ---
  router.post('/consumption/load-sample', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_inventory');
    const isHospitalStaff = user.role === 'hospital' || user.role === 'pharmacist';
    if (!isAdminEdit && !isHospitalStaff) {
      res.status(403).json({ error: 'Not authorized to load sample forecasting history.' });
      return;
    }

    const result = loadLabelledSampleConsumptionHistory(user.full_name);
    invalidateAiCache();
    logActivity(
      user,
      'Loaded Sample Consumption Test Series',
      'AI Forecasting',
      null,
      `Loaded ${result.insertedCount} clearly labelled sample daily consumption records across ${result.seriesCount} hospital-medicine series.`
    );
    broadcastEvent('ai_updated', { sampleLoaded: true });

    res.json({
      ok: true,
      ...result,
      notice:
        'Clearly labelled sample historical test series loaded (source: sample_baseline). Remaining medicines without 3+ daily records continue to show honest insufficient-data warnings.',
    });
  });

  // --- Persisted AI Insights History ---
  router.get('/insights-history', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!canAccessAiInventory(user)) {
      res.status(403).json({ error: 'Not authorized to view AI insights history.' });
      return;
    }

    const rows =
      user.role === 'admin'
        ? (db
            .prepare(
              `SELECT a.*, h.name as hospital_name, m.name as medicine_name
               FROM ai_insights_history a
               LEFT JOIN hospitals h ON h.id = a.hospital_id
               LEFT JOIN medicines m ON m.id = a.medicine_id
               ORDER BY a.created_at DESC
               LIMIT 50`
            )
            .all() as any[])
        : (db
            .prepare(
              `SELECT a.*, h.name as hospital_name, m.name as medicine_name
               FROM ai_insights_history a
               LEFT JOIN hospitals h ON h.id = a.hospital_id
               LEFT JOIN medicines m ON m.id = a.medicine_id
               WHERE a.scope_hospital_id = ? OR a.hospital_id = ?
               ORDER BY a.created_at DESC
               LIMIT 50`
            )
            .all(user.hospital_id, user.hospital_id) as any[]);

    res.json({
      items: rows.map((r) => ({
        id: r.id,
        module: r.module,
        hospital_id: r.hospital_id,
        hospital_name: r.hospital_name || 'Network-wide',
        medicine_id: r.medicine_id,
        medicine_name: r.medicine_name || 'Multiple Medicines',
        risk_level: r.risk_level,
        method: r.method,
        summary: r.summary,
        created_at: r.created_at,
      })),
    });
  });

  router.post('/insights-history/snapshot', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!canAccessAiInventory(user)) {
      res.status(403).json({ error: 'Not authorized to save AI insight snapshots.' });
      return;
    }

    const scopeHospitalId = user.role === 'admin' ? null : user.hospital_id;
    const predictions = computeStockoutPredictions({ hospitalId: scopeHospitalId });
    const critical = predictions.filter((p) => p.risk_level === 'CRITICAL');
    const high = predictions.filter((p) => p.risk_level === 'HIGH');
    const surplus = computeSurplusDetection({ hospitalId: scopeHospitalId });
    const matches = computeHospitalMatching({ hospitalId: scopeHospitalId });

    const topAlert = critical[0] || high[0] || predictions[0];
    recordAiInsightSnapshot({
      scopeHospitalId,
      module: 'stockout_prediction',
      hospitalId: topAlert?.hospital_id || scopeHospitalId,
      medicineId: topAlert?.medicine_id || null,
      riskLevel: critical.length > 0 ? 'CRITICAL' : high.length > 0 ? 'HIGH' : 'LOW',
      method: topAlert?.calculation_method || 'Weighted Moving Average + Deterministic Thresholds',
      summary: `Snapshot: ${predictions.length} medicines analysed — ${critical.length} CRITICAL, ${high.length} HIGH risk, ${surplus.length} surplus items, ${matches.length} redistribution matches.`,
      payload: {
        criticalCount: critical.length,
        highCount: high.length,
        surplusCount: surplus.length,
        matchingCount: matches.length,
      },
      createdById: user.id,
    });

    res.status(201).json({ ok: true });
  });

  // --- Module D: Server-Side Gemini MedTrust AI Assistant ---
  router.get('/assistant/history', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT id, role, message, grounding_meta_json, created_at
         FROM ai_conversations
         WHERE user_id = ?
         ORDER BY created_at ASC
         LIMIT 40`
      )
      .all(user.id) as any[];

    res.json({
      geminiConfigured: isGeminiConfigured(),
      messages: rows.map((r) => {
        let grounding = null;
        if (r.grounding_meta_json) {
          try {
            grounding = JSON.parse(r.grounding_meta_json);
          } catch {
            grounding = null;
          }
        }
        return {
          id: r.id,
          role: r.role as 'user' | 'assistant',
          message: r.message,
          grounding,
          created_at: r.created_at,
        };
      }),
    });
  });

  router.delete('/assistant/history', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    db.prepare('DELETE FROM ai_conversations WHERE user_id = ?').run(user.id);
    res.json({ ok: true });
  });

  router.post('/assistant/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const message = String(req.body?.message || '').trim();
    if (!message) {
      res.status(400).json({ error: 'Please enter a question for MedTrust AI Assistant.' });
      return;
    }
    if (message.length > 1500) {
      res.status(400).json({ error: 'Question is too long (maximum 1,500 characters).' });
      return;
    }

    const recentHistory = db
      .prepare(
        `SELECT role, message
         FROM ai_conversations
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 6`
      )
      .all(user.id) as { role: string; message: string }[];
    recentHistory.reverse();

    try {
      const result = await generateGroundedAssistantReply({
        user,
        message,
        recentHistory,
      });

      const userMsgId = generateId('AIC');
      const assistantMsgId = generateId('AIC');
      const nowUser = new Date().toISOString();
      const nowAssistant = new Date(Date.now() + 5).toISOString();

      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO ai_conversations (id, user_id, hospital_id, role, message, grounding_meta_json, created_at)
           VALUES (?, ?, ?, 'user', ?, NULL, ?)`
        ).run(userMsgId, user.id, user.hospital_id || null, message, nowUser);

        db.prepare(
          `INSERT INTO ai_conversations (id, user_id, hospital_id, role, message, grounding_meta_json, created_at)
           VALUES (?, ?, ?, 'assistant', ?, ?, ?)`
        ).run(
          assistantMsgId,
          user.id,
          user.hospital_id || null,
          result.reply,
          JSON.stringify(result.grounding),
          nowAssistant
        );
      });
      tx();

      res.json({
        ok: true,
        userMessage: {
          id: userMsgId,
          role: 'user',
          message,
          grounding: null,
          created_at: nowUser,
        },
        assistantMessage: {
          id: assistantMsgId,
          role: 'assistant',
          message: result.reply,
          grounding: result.grounding,
          created_at: nowAssistant,
        },
      });
    } catch (err: any) {
      const msg = err?.message || 'MedTrust AI Assistant could not generate a response right now.';
      res.status(503).json({
        error: msg,
        geminiConfigured: isGeminiConfigured(),
      });
    }
  });

  return router;
}
