import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

vi.mock('@google/genai', () => {
  return {
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: vi.fn().mockResolvedValue({
          text: 'Based on your verified MedTrust snapshot, Epinephrine 1mg/mL at Sunrise Multi-Specialty Hospital is at CRITICAL risk and requires immediate authorized review.',
        }),
      };
    },
  };
});

describe('MedTrust AI Intelligence Engine & Grounded Gemini Assistant', () => {
  let ctx: TestContext;
  let adminToken: string;
  let sunriseToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    adminToken = (await ctx.login('admin@medtrust.demo', 'MedTrust@Admin2026')).token;
    sunriseToken = (await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  describe('WMA & OLS Statistical Forecasting Unit Checks', () => {
    it('handles empty consumption arrays safely without returning NaN', () => {
      const stats = ctx.aiEngine.computeConsumptionStats([]);
      expect(stats.simpleAverage).toBe(0);
      expect(stats.weightedAverage).toBe(0);
      expect(stats.slopePerDay).toBe(0);
      expect(stats.trend).toBe('Stable');
      expect(Number.isNaN(stats.weightedAverage)).toBe(false);
    });

    it('computes accurate WMA, OLS slope, and Rising/Stable/Declining trends', () => {
      // Chronological rising series: [10, 12, 14, 16, 18]
      // Simple avg = 14
      // WMA = (10*1 + 12*2 + 14*3 + 16*4 + 18*5) / (1+2+3+4+5) = 230 / 15 = 15.33
      // OLS slope = +2.0 / day
      const rising = ctx.aiEngine.computeConsumptionStats([10, 12, 14, 16, 18]);
      expect(rising.simpleAverage).toBe(14);
      expect(rising.weightedAverage).toBe(15.33);
      expect(rising.slopePerDay).toBe(2);
      expect(rising.trend).toBe('Rising');

      const stable = ctx.aiEngine.computeConsumptionStats([20, 20, 20, 20]);
      expect(stable.simpleAverage).toBe(20);
      expect(stable.weightedAverage).toBe(20);
      expect(stable.slopePerDay).toBe(0);
      expect(stable.trend).toBe('Stable');

      const declining = ctx.aiEngine.computeConsumptionStats([30, 24, 18, 12]);
      expect(declining.slopePerDay).toBe(-6);
      expect(declining.trend).toBe('Declining');
    });
  });

  describe('Module A: Honest Stockout Prediction & Historical Consumption Logging', () => {
    it('reports insufficient historical data honestly when <3 daily consumption records exist', async () => {
      const predRes = await ctx.request('/api/ai/predictions?pageSize=50', { token: sunriseToken });
      expect(predRes.status).toBe(200);
      const items = predRes.data.items as any[];
      expect(items.length).toBeGreaterThan(0);

      // Every item should be scoped to Sunrise (HSP-001)
      expect(items.every((p) => p.hospital_id === 'HSP-001')).toBe(true);

      // Epinephrine (MED-001) at Sunrise initially has <3 daily consumption logs
      const epi = items.find((p) => p.medicine_id === 'MED-001');
      expect(epi).toBeDefined();
      expect(epi.has_sufficient_history).toBe(false);
      expect(epi.estimated_days_remaining).toBeNull();
      expect(epi.estimated_stockout_date).toBeNull();
      expect(epi.confidence).toBe('Insufficient Data');
      expect(epi.consumption_trend).toBe('Insufficient Data');
      // Incoming confirmed transfer TRF-7001 (80 units to HSP-001) is factored in
      expect(epi.incoming_confirmed_transfers).toBeGreaterThanOrEqual(80);
    });

    it('unlocks WMA/OLS days-remaining forecast once 3+ daily consumption logs are recorded', async () => {
      // Log 4 days of real daily consumption for MED-002 (Insulin) at Sunrise (HSP-001)
      const series = [
        { offset: -4, qty: 10 },
        { offset: -3, qty: 12 },
        { offset: -2, qty: 14 },
        { offset: -1, qty: 16 },
      ];
      for (const point of series) {
        const res = await ctx.request('/api/ai/consumption', {
          method: 'POST',
          token: sunriseToken,
          body: {
            medicine_id: 'MED-002',
            record_date: ctx.dbHelpers.daysFromNow(point.offset),
            quantity_consumed: point.qty,
            notes: 'Verified ward dispensing log',
          },
        });
        expect(res.status).toBe(201);
      }

      const detailRes = await ctx.request('/api/ai/forecasts/MED-002', { token: sunriseToken });
      expect(detailRes.status).toBe(200);
      const pred = detailRes.data.prediction;
      expect(pred.has_sufficient_history).toBe(true);
      expect(pred.historical_days_count).toBeGreaterThanOrEqual(4);
      expect(pred.uses_sample_data).toBe(false);
      expect(pred.average_daily_consumption).toBeGreaterThan(0);
      expect(pred.weighted_daily_consumption).toBeGreaterThan(0);
      expect(pred.estimated_days_remaining).not.toBeNull();
      expect(pred.estimated_stockout_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).toContain(pred.risk_level);
      expect(detailRes.data.projectedTrajectory.length).toBe(8); // Day 0..7
    });

    it('loads clearly labelled sample test series on explicit opt-in without hiding data provenance', async () => {
      const sampleRes = await ctx.request('/api/ai/consumption/load-sample', {
        method: 'POST',
        token: adminToken,
      });
      expect(sampleRes.status).toBe(200);
      expect(sampleRes.data.ok).toBe(true);
      expect(sampleRes.data.insertedCount).toBeGreaterThan(0);

      const metaRes = await ctx.request('/api/ai/meta', { token: adminToken });
      expect(metaRes.status).toBe(200);
      expect(metaRes.data.hasSampleConsumptionData).toBe(true);

      const predRes = await ctx.request('/api/ai/predictions?pageSize=50', { token: adminToken });
      const sampleBacked = predRes.data.items.filter((p: any) => p.uses_sample_data);
      expect(sampleBacked.length).toBeGreaterThan(0);
    });
  });

  describe('Module B: Surplus Detection & Safety Stock Protection', () => {
    it('identifies transferable surplus while protecting safety stock and strictly excluding expired or <=7d batches', async () => {
      // Insert a batch expiring in 5 days at CityCare (should be excluded from transferable surplus)
      const shortExpRes = await ctx.request('/api/inventory', {
        method: 'POST',
        token: adminToken,
        body: {
          hospital_id: 'HSP-002',
          medicine_name: 'Short Expiry Test Drug',
          batch_number: 'SHORT-EXP-5D',
          manufacturer: 'TestMfg',
          available_quantity: 500,
          minimum_required: 20,
          expiry_date: ctx.dbHelpers.daysFromNow(5),
        },
      });
      expect(shortExpRes.status).toBe(201);

      const surplusRes = await ctx.request('/api/ai/surplus', { token: adminToken });
      expect(surplusRes.status).toBe(200);
      const items = surplusRes.data.items as any[];
      expect(items.length).toBeGreaterThan(0);

      // Expired Atropine (MED-012 at HSP-003) and 5-day expiry batch must NEVER appear in transferable surplus
      expect(items.some((s) => s.medicine_name === 'Short Expiry Test Drug')).toBe(false);
      expect(items.some((s) => s.medicine_id === 'MED-012' && s.hospital_id === 'HSP-003')).toBe(false);

      // Every surplus item must keep safety stock + committed outgoing intact and days_to_expiry > 7
      for (const item of items) {
        expect(item.days_to_expiry).toBeGreaterThan(7);
        expect(item.safety_stock_quantity).toBeGreaterThan(0);
        expect(item.confirmed_transferable_quantity).toBeLessThanOrEqual(
          Math.max(0, item.available_quantity - item.safety_stock_quantity - item.committed_outgoing_quantity)
        );
      }

      // Near-expiry surplus filter should surface Ceftriaxone at CityCare (expires in ~26 days)
      const nearExpRes = await ctx.request('/api/ai/surplus?near_expiry_only=true', { token: adminToken });
      expect(nearExpRes.status).toBe(200);
      expect(nearExpRes.data.items.every((s: any) => s.is_near_expiry_priority === true)).toBe(true);
    });
  });

  describe('Module C: Intelligent 100-Point Hospital Matching (Human-in-the-Loop)', () => {
    it('returns transparent 100-point scored matches and NEVER auto-creates requests or transfers', async () => {
      const reqCountBefore = (ctx.db.prepare('SELECT COUNT(*) as c FROM medicine_requests').get() as any).c;
      const trfCountBefore = (ctx.db.prepare('SELECT COUNT(*) as c FROM transfers').get() as any).c;

      const matchRes = await ctx.request('/api/ai/matching', { token: adminToken });
      expect(matchRes.status).toBe(200);
      expect(matchRes.data.requiresHumanApproval).toBe(true);

      const overviewRes = await ctx.request('/api/ai/overview', { token: adminToken });
      expect(overviewRes.status).toBe(200);
      expect(overviewRes.data.charts.riskDistribution).toHaveLength(4);

      const items = matchRes.data.items as any[];
      expect(items.length).toBeGreaterThan(0);

      for (const rec of items) {
        expect(rec.requires_human_approval).toBe(true);
        for (const cand of rec.candidates) {
          const b = cand.score_breakdown;
          const sum =
            b.availability_score +
            b.expiry_score +
            b.distance_score +
            b.safety_margin_score +
            b.urgency_bonus;
          expect(cand.score).toBe(Math.min(100, Math.round(sum)));
          expect(cand.score).toBeGreaterThanOrEqual(0);
          expect(cand.score).toBeLessThanOrEqual(100);
          expect(cand.days_to_expiry).toBeGreaterThan(7);
          expect(cand.explanation.length).toBeGreaterThan(10);
          // Unverified hospitals (HSP-004, HSP-007) must never be recommended as suppliers
          expect(['HSP-004', 'HSP-007']).not.toContain(cand.supplier_hospital_id);
        }
      }

      // Assert zero automatic requests or transfers were created
      const reqCountAfter = (ctx.db.prepare('SELECT COUNT(*) as c FROM medicine_requests').get() as any).c;
      const trfCountAfter = (ctx.db.prepare('SELECT COUNT(*) as c FROM transfers').get() as any).c;
      expect(reqCountAfter).toBe(reqCountBefore);
      expect(trfCountAfter).toBe(trfCountBefore);
    });
  });

  describe('Module D: Server-Side Gemini AI Assistant & Fallback Behavior', () => {
    it('returns graceful 503 fallback when GEMINI_API_KEY is unconfigured without breaking core AI modules', async () => {
      delete process.env.GEMINI_API_KEY;
      expect(ctx.aiGemini.isGeminiConfigured()).toBe(false);

      const chatRes = await ctx.request('/api/ai/assistant/chat', {
        method: 'POST',
        token: sunriseToken,
        body: { message: 'Which medicines are at critical risk?' },
      });
      expect(chatRes.status).toBe(503);
      expect(chatRes.data.geminiConfigured).toBe(false);
      expect(chatRes.data.error).toContain('GEMINI_API_KEY');

      // Core deterministic modules still succeed
      const predRes = await ctx.request('/api/ai/predictions', { token: sunriseToken });
      expect(predRes.status).toBe(200);
    });

    it('validates chat input, persists grounded assistant history when configured, and supports clearing history', async () => {
      const emptyMsg = await ctx.request('/api/ai/assistant/chat', {
        method: 'POST',
        token: sunriseToken,
        body: { message: '   ' },
      });
      expect(emptyMsg.status).toBe(400);

      const tooLongMsg = await ctx.request('/api/ai/assistant/chat', {
        method: 'POST',
        token: sunriseToken,
        body: { message: 'a'.repeat(1501) },
      });
      expect(tooLongMsg.status).toBe(400);

      // Enable mock test key (uses mocked GoogleGenAI above; no external API call)
      process.env.GEMINI_API_KEY = 'test-mock-gemini-key-not-real';
      try {
        const chatRes = await ctx.request('/api/ai/assistant/chat', {
          method: 'POST',
          token: sunriseToken,
          body: { message: 'Summarize our highest stockout risk.' },
        });
        expect(chatRes.status).toBe(200);
        expect(chatRes.data.ok).toBe(true);
        expect(chatRes.data.assistantMessage.message).toContain('Sunrise Multi-Specialty Hospital');
        expect(chatRes.data.assistantMessage.grounding.hospitalScopeName).toBe('Sunrise Multi-Specialty Hospital');

        // Persisted in conversation history
        const histRes = await ctx.request('/api/ai/assistant/history', { token: sunriseToken });
        expect(histRes.status).toBe(200);
        expect(histRes.data.messages.length).toBe(2);

        // Clear history
        const clearRes = await ctx.request('/api/ai/assistant/history', {
          method: 'DELETE',
          token: sunriseToken,
        });
        expect(clearRes.status).toBe(200);

        const histAfter = await ctx.request('/api/ai/assistant/history', { token: sunriseToken });
        expect(histAfter.data.messages.length).toBe(0);
      } finally {
        delete process.env.GEMINI_API_KEY;
      }
    });
  });
});
