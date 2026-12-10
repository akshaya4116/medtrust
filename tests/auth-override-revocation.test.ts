import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

const ALL_TABLES = [
  'hospitals',
  'users',
  'hospital_documents',
  'hospital_reviews',
  'medicines',
  'inventory',
  'stock_transactions',
  'medicine_requests',
  'transfers',
  'notifications',
  'announcements',
  'invitations',
  'daily_consumption_records',
  'inventory_snapshots',
  'ai_insights_history',
  'ai_conversations',
];

describe('Environment Password Override & Global Session Revocation', () => {
  let ctx: TestContext;
  const CUSTOM_ADMIN_PASS = 'OverrideAdmin#Test2026';
  const CUSTOM_REVIEWER_PASS = 'OverrideReview#Test2026';

  beforeAll(async () => {
    ctx = await createIsolatedTestServer({
      envOverrides: {
        MEDTRUST_ADMIN_PASSWORD: CUSTOM_ADMIN_PASS,
        MEDTRUST_REVIEWER_PASSWORD: CUSTOM_REVIEWER_PASS,
      },
    });
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('applies MEDTRUST_ADMIN_PASSWORD and MEDTRUST_REVIEWER_PASSWORD overrides cleanly on startup', async () => {
    const oldAdminAttempt = await ctx.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@medtrust.demo', password: 'MedTrust@Admin2026' },
    });
    expect(oldAdminAttempt.status).toBe(401);

    const overrideAdmin = await ctx.login('admin@medtrust.demo', CUSTOM_ADMIN_PASS);
    expect(overrideAdmin.user.role).toBe('admin');

    const overrideReviewer = await ctx.login('reviewer1@medtrust.demo', CUSTOM_REVIEWER_PASS);
    expect(overrideReviewer.user.role).toBe('reviewer');
  });

  it('enforces authorization and explicit confirmation before revoking all sessions globally', async () => {
    const admin = await ctx.login('admin@medtrust.demo', CUSTOM_ADMIN_PASS);
    const reviewer = await ctx.login('reviewer1@medtrust.demo', CUSTOM_REVIEWER_PASS);
    const hospital = await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026');
    const pharmacist = await ctx.login('pharmacist.sunrise@medtrust.demo', 'Pharma@Sunrise2026');

    // Non-admins receive 403 on summary & revoke-all
    for (const nonAdminToken of [reviewer.token, hospital.token, pharmacist.token]) {
      expect((await ctx.request('/api/admin/sessions/summary', { token: nonAdminToken })).status).toBe(403);
      expect(
        (
          await ctx.request('/api/admin/sessions/revoke-all', {
            method: 'POST',
            token: nonAdminToken,
            body: { confirm: true, confirmation_text: 'REVOKE ALL SESSIONS' },
          })
        ).status
      ).toBe(403);
    }

    // Summary reflects active sessions across multiple accounts
    const summary = await ctx.request('/api/admin/sessions/summary', { token: admin.token });
    expect(summary.status).toBe(200);
    expect(summary.data.activeSessionCount).toBeGreaterThanOrEqual(4);
    expect(summary.data.affectedUserCount).toBeGreaterThanOrEqual(4);

    // Missing or wrong confirmation phrase returns 400 and does NOT revoke sessions
    const badConfirm = await ctx.request('/api/admin/sessions/revoke-all', {
      method: 'POST',
      token: admin.token,
      body: { confirm: true, confirmation_text: 'WRONG PHRASE' },
    });
    expect(badConfirm.status).toBe(400);
    expect((await ctx.request('/api/auth/me', { token: hospital.token })).status).toBe(200);

    // Snapshot all operational table counts prior to revocation
    const beforeCounts: Record<string, number> = {};
    for (const table of ALL_TABLES) {
      beforeCounts[table] = (ctx.db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as any).c;
    }

    // Execute global session revocation with explicit confirmation
    const revokeRes = await ctx.request('/api/admin/sessions/revoke-all', {
      method: 'POST',
      token: admin.token,
      body: { confirm: true, confirmation_text: 'REVOKE ALL SESSIONS' },
    });
    expect(revokeRes.status).toBe(200);
    expect(revokeRes.data.ok).toBe(true);
    expect(revokeRes.data.requiresFreshLogin).toBe(true);
    expect(revokeRes.data.revokedSessionsCount).toBeGreaterThanOrEqual(4);

    // Response must never expose tokens or password hashes
    const serialized = JSON.stringify(revokeRes.data);
    expect(serialized).not.toContain(admin.token);
    expect(serialized).not.toContain(hospital.token);
    expect(serialized).not.toContain(CUSTOM_ADMIN_PASS);

    // Every previously valid token across all roles immediately receives HTTP 401
    for (const tok of [admin.token, reviewer.token, hospital.token, pharmacist.token]) {
      const check = await ctx.request('/api/auth/me', { token: tok });
      expect(check.status).toBe(401);
    }

    // Sessions table is completely cleared
    const remainingSessions = (ctx.db.prepare('SELECT COUNT(*) as c FROM sessions').get() as any).c;
    expect(remainingSessions).toBe(0);

    // All operational and AI tables are 100% preserved
    for (const table of ALL_TABLES) {
      const afterCount = (ctx.db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as any).c;
      expect(afterCount, `Table ${table} should be completely preserved`).toBe(beforeCounts[table]);
    }

    // Audit log records the security action without leaking tokens or passwords
    const auditLog = ctx.db
      .prepare("SELECT * FROM activity_logs WHERE action = 'Revoked All Active Sessions' ORDER BY created_at DESC LIMIT 1")
      .get() as any;
    expect(auditLog).toBeDefined();
    expect(auditLog.details).not.toContain(admin.token);
    expect(auditLog.details).not.toContain(CUSTOM_ADMIN_PASS);

    // Fresh login works immediately after global revocation
    const freshLogin = await ctx.login('admin@medtrust.demo', CUSTOM_ADMIN_PASS);
    expect(freshLogin.token).not.toBe(admin.token);
    expect((await ctx.request('/api/auth/me', { token: freshLogin.token })).status).toBe(200);
  });
});
