import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

describe('Authentication, Authorization & Security Controls', () => {
  let ctx: TestContext;
  let adminToken: string;
  let reviewerToken: string;
  let sunriseToken: string;
  let citycareToken: string;
  let pharmaToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    adminToken = (await ctx.login('admin@medtrust.demo', 'MedTrust@Admin2026')).token;
    reviewerToken = (await ctx.login('reviewer1@medtrust.demo', 'MedTrust@Review2026')).token;
    sunriseToken = (await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026')).token;
    citycareToken = (await ctx.login('citycare@medtrust.demo', 'CityCare@Hospital2026')).token;
    pharmaToken = (await ctx.login('pharmacist.sunrise@medtrust.demo', 'Pharma@Sunrise2026')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  describe('Password hashing & verification', () => {
    it('hashes passwords with unique per-password salts and verifies correctly', () => {
      const h1 = ctx.dbHelpers.hashPassword('StrongPass!2026');
      const h2 = ctx.dbHelpers.hashPassword('StrongPass!2026');
      expect(h1).not.toBe(h2);
      expect(h1).toContain(':');
      expect(ctx.dbHelpers.verifyPassword('StrongPass!2026', h1)).toBe(true);
      expect(ctx.dbHelpers.verifyPassword('WrongPass!2026', h1)).toBe(false);
      expect(ctx.dbHelpers.verifyPassword('StrongPass!2026', 'malformed-hash')).toBe(false);
    });
  });

  describe('Login, session lifecycle & security headers', () => {
    it('rejects missing credentials with 400 and invalid credentials with 401', async () => {
      const missing = await ctx.request('/api/auth/login', { method: 'POST', body: { email: '' } });
      expect(missing.status).toBe(400);

      const wrongPwd = await ctx.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'admin@medtrust.demo', password: 'WrongPassword123' },
      });
      expect(wrongPwd.status).toBe(401);

      const unknownEmail = await ctx.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'nonexistent@medtrust.demo', password: 'AnyPassword123' },
      });
      expect(unknownEmail.status).toBe(401);
    });

    it('creates a valid session on login and invalidates it on logout', async () => {
      const loginRes = await ctx.request('/api/auth/login', {
        method: 'POST',
        body: { email: 'greenlife@medtrust.demo', password: 'GreenLife@Hospital2026' },
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.data.token).toBeTruthy();
      expect(loginRes.data.user.role).toBe('hospital');
      expect(loginRes.data.user.password_hash).toBeUndefined();

      const meOk = await ctx.request('/api/auth/me', { token: loginRes.data.token });
      expect(meOk.status).toBe(200);
      expect(meOk.data.user.email).toBe('greenlife@medtrust.demo');

      const logoutRes = await ctx.request('/api/auth/logout', {
        method: 'POST',
        token: loginRes.data.token,
      });
      expect(logoutRes.status).toBe(200);

      const meAfterLogout = await ctx.request('/api/auth/me', { token: loginRes.data.token });
      expect(meAfterLogout.status).toBe(401);
    });

    it('returns 401 on protected core and AI routes without a valid token', async () => {
      const endpoints = [
        '/api/auth/me',
        '/api/dashboard',
        '/api/hospitals',
        '/api/inventory',
        '/api/requests',
        '/api/transfers',
        '/api/reports',
        '/api/team',
        '/api/admin/sessions/summary',
        '/api/ai/overview',
        '/api/ai/predictions',
        '/api/ai/surplus',
        '/api/ai/matching',
        '/api/ai/assistant/history',
      ];
      for (const ep of endpoints) {
        const res = await ctx.request(ep);
        expect(res.status, `Expected 401 on ${ep}`).toBe(401);

        const badTokenRes = await ctx.request(ep, { token: 'invalid-fake-token-000' });
        expect(badTokenRes.status, `Expected 401 with bad token on ${ep}`).toBe(401);
      }
    });

    it('sets defensive security headers and omits X-Powered-By', async () => {
      const res = await ctx.request('/api/auth/me', { token: adminToken });
      expect(res.status).toBe(200);
      expect(res.headers.get('x-powered-by')).toBeNull();
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
      expect(res.headers.get('permissions-policy')).toContain('geolocation=()');
    });

    it('invalidates other active sessions when a user changes their password', async () => {
      const s1 = await ctx.login('greenlife@medtrust.demo', 'GreenLife@Hospital2026');
      const s2 = await ctx.login('greenlife@medtrust.demo', 'GreenLife@Hospital2026');

      const changeRes = await ctx.request('/api/profile/change-password', {
        method: 'POST',
        token: s1.token,
        body: {
          current_password: 'GreenLife@Hospital2026',
          new_password: 'GreenLife@NewPass2026',
        },
      });
      expect(changeRes.status).toBe(200);

      // Current session remains valid
      const s1Check = await ctx.request('/api/auth/me', { token: s1.token });
      expect(s1Check.status).toBe(200);

      // Other concurrent session is immediately invalidated
      const s2Check = await ctx.request('/api/auth/me', { token: s2.token });
      expect(s2Check.status).toBe(401);

      // Restore original password so downstream tests stay predictable
      const restore = await ctx.request('/api/profile/change-password', {
        method: 'POST',
        token: s1.token,
        body: {
          current_password: 'GreenLife@NewPass2026',
          new_password: 'GreenLife@Hospital2026',
        },
      });
      expect(restore.status).toBe(200);
    });
  });

  describe('Role-based access control & hospital data isolation', () => {
    it('blocks compliance reviewers from operational inventory, transfers, requests, reports, and AI endpoints', async () => {
      const blockedForReviewer = [
        '/api/inventory',
        '/api/stock-transactions',
        '/api/requests',
        '/api/transfers',
        '/api/reports',
        '/api/ai/meta',
        '/api/ai/overview',
        '/api/ai/predictions',
        '/api/ai/surplus',
        '/api/ai/matching',
        '/api/team',
        '/api/activity-logs',
      ];
      for (const ep of blockedForReviewer) {
        const res = await ctx.request(ep, { token: reviewerToken });
        expect(res.status, `Reviewer should receive 403 on ${ep}`).toBe(403);
      }

      // Reviewer CAN inspect hospital compliance documents and reviews, but receives empty operational arrays
      const hospDetail = await ctx.request('/api/hospitals/HSP-001', { token: reviewerToken });
      expect(hospDetail.status).toBe(200);
      expect(Array.isArray(hospDetail.data.hospital.documents)).toBe(true);
      expect(hospDetail.data.inventory).toEqual([]);
      expect(hospDetail.data.pharmacists).toEqual([]);
      expect(hospDetail.data.requests).toEqual([]);
      expect(hospDetail.data.transfers).toEqual([]);
    });

    it('prevents cross-hospital access to private documents, pharmacists, requests, transfers, and AI forecasts', async () => {
      // Sunrise (HSP-001) viewing CityCare (HSP-002): gets verified public inventory only, no private docs/pharmacists/requests
      const crossDetail = await ctx.request('/api/hospitals/HSP-002', { token: sunriseToken });
      expect(crossDetail.status).toBe(200);
      expect(crossDetail.data.hospital.documents).toEqual([]);
      expect(crossDetail.data.hospital.reviews).toEqual([]);
      expect(crossDetail.data.pharmacists).toEqual([]);
      expect(crossDetail.data.requests).toEqual([]);
      expect(crossDetail.data.transfers).toEqual([]);
      expect(crossDetail.data.inventory.length).toBeGreaterThan(0);

      // Sunrise cannot view CityCare private AI forecasts or log consumption for CityCare
      const crossPred = await ctx.request('/api/ai/predictions?hospital_id=HSP-002', { token: sunriseToken });
      expect(crossPred.status).toBe(403);

      const crossCons = await ctx.request('/api/ai/consumption', {
        method: 'POST',
        token: sunriseToken,
        body: { hospital_id: 'HSP-002', medicine_id: 'MED-001', quantity_consumed: 5 },
      });
      expect(crossCons.status).toBe(403);

      // Sunrise cannot edit CityCare's hospital profile
      const crossProfile = await ctx.request('/api/hospitals/HSP-002', {
        method: 'PATCH',
        token: sunriseToken,
        body: { name: 'Tampered Name' },
      });
      expect(crossProfile.status).toBe(403);

      // Pharmacist cannot edit even their own hospital's profile
      const pharmaProfile = await ctx.request('/api/hospitals/HSP-001', {
        method: 'PATCH',
        token: pharmaToken,
        body: { name: 'Pharmacist Edit Attempt' },
      });
      expect(pharmaProfile.status).toBe(403);
    });

    it('enforces notification ownership so one hospital cannot mark another hospital notification read', async () => {
      const cityNotifs = await ctx.request('/api/notifications', { token: citycareToken });
      expect(cityNotifs.status).toBe(200);
      const cityOnly = cityNotifs.data.notifications.find((n: any) => n.target_hospital_id === 'HSP-002');
      expect(cityOnly).toBeDefined();

      // Sunrise (HSP-001) trying to mark CityCare's (HSP-002) notification read gets 404
      const crossRead = await ctx.request(`/api/notifications/${cityOnly.id}/read`, {
        method: 'PATCH',
        token: sunriseToken,
      });
      expect(crossRead.status).toBe(404);

      // CityCare marking its own notification read succeeds
      const ownRead = await ctx.request(`/api/notifications/${cityOnly.id}/read`, {
        method: 'PATCH',
        token: citycareToken,
      });
      expect(ownRead.status).toBe(200);
    });
  });

  describe('Admin granular permissions, credential hardening & primary admin protection', () => {
    it('rejects hardcoded/missing passwords when creating pharmacists or inviting team members', async () => {
      const noPwdPharma = await ctx.request('/api/users/pharmacist', {
        method: 'POST',
        token: adminToken,
        body: {
          email: 'nopwd.pharma@medtrust.demo',
          full_name: 'No Pwd Pharma',
          hospital_id: 'HSP-001',
        },
      });
      expect(noPwdPharma.status).toBe(400);

      const noPwdInvite = await ctx.request('/api/team/invite', {
        method: 'POST',
        token: adminToken,
        body: {
          email: 'nopwd.admin@medtrust.demo',
          full_name: 'No Pwd Admin',
          designation: 'Coordinator',
          permissions: ['dashboard_access'],
        },
      });
      expect(noPwdInvite.status).toBe(400);
    });

    it('invites a restricted sub-admin without leaking password hints, filters invalid permissions, and enforces permission boundaries', async () => {
      const inviteRes = await ctx.request('/api/team/invite', {
        method: 'POST',
        token: adminToken,
        body: {
          email: 'limited.admin@medtrust.demo',
          full_name: 'Limited Coordinator',
          designation: 'Reports Analyst',
          role: 'admin',
          password: 'Limited@Admin2026',
          permissions: ['dashboard_access', 'view_reports', 'bogus_super_perm'],
        },
      });
      expect(inviteRes.status).toBe(201);
      expect(inviteRes.data.tempPassword).toBeUndefined();

      // Verify invitation record in DB has NULL temp_password_hint and sanitized permissions
      const invRow = ctx.db
        .prepare('SELECT temp_password_hint, permissions_json FROM invitations WHERE email = ?')
        .get('limited.admin@medtrust.demo') as any;
      expect(invRow.temp_password_hint).toBeNull();
      expect(JSON.parse(invRow.permissions_json)).toEqual(['dashboard_access', 'view_reports']);

      // Verify GET /api/team does not expose any password hint
      const teamRes = await ctx.request('/api/team', { token: adminToken });
      expect(teamRes.status).toBe(200);
      for (const inv of teamRes.data.invitations) {
        expect(inv.temp_password_hint).toBeNull();
      }

      // Sign in as restricted sub-admin
      const sub = await ctx.login('limited.admin@medtrust.demo', 'Limited@Admin2026');

      // Permitted endpoints return 200
      expect((await ctx.request('/api/dashboard', { token: sub.token })).status).toBe(200);
      expect((await ctx.request('/api/reports', { token: sub.token })).status).toBe(200);

      // Unpermitted endpoints return 403
      expect((await ctx.request('/api/team', { token: sub.token })).status).toBe(403);
      expect((await ctx.request('/api/activity-logs', { token: sub.token })).status).toBe(403);
      expect((await ctx.request('/api/inventory', { token: sub.token })).status).toBe(403);
      expect((await ctx.request('/api/admin/sessions/summary', { token: sub.token })).status).toBe(403);

      // Primary administrator cannot be suspended, restricted, or deleted
      const primaryAdmin = ctx.db.prepare('SELECT id FROM users WHERE is_primary_admin = 1').get() as any;
      expect(primaryAdmin).toBeDefined();

      const suspendPrimary = await ctx.request(`/api/users/${primaryAdmin.id}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'Suspended' },
      });
      expect(suspendPrimary.status).toBe(403);

      const deletePrimary = await ctx.request(`/api/team/${primaryAdmin.id}`, {
        method: 'DELETE',
        token: adminToken,
      });
      expect(deletePrimary.status).toBe(403);
    });
  });
});
