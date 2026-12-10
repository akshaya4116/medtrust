import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

describe('Hospital Registration, Compliance Verification & Network Eligibility', () => {
  let ctx: TestContext;
  let reviewerToken: string;
  let sunriseToken: string;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    reviewerToken = (await ctx.login('reviewer1@medtrust.demo', 'MedTrust@Review2026')).token;
    sunriseToken = (await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026')).token;
    adminToken = (await ctx.login('admin@medtrust.demo', 'MedTrust@Admin2026')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('validates registration fields, rejects malicious certificate filenames, and blocks duplicate emails', async () => {
    // Reject path traversal in certificate filename
    const badPath = await ctx.request('/api/auth/register-hospital', {
      method: 'POST',
      body: {
        name: 'Traversal Hospital',
        registration_number: 'TS-REG-9991',
        contact_person: 'Dr. Test',
        email: 'traversal@medtrust.demo',
        password: 'ValidPassword@2026',
        phone: '+91-40-5555-1111',
        address: '100 Main Road',
        cert_file_name: '../../etc/passwd.pdf',
      },
    });
    expect(badPath.status).toBe(400);

    // Reject disallowed file extension (.exe / .html)
    const badExt = await ctx.request('/api/auth/register-hospital', {
      method: 'POST',
      body: {
        name: 'Bad Ext Hospital',
        registration_number: 'TS-REG-9992',
        contact_person: 'Dr. Test',
        email: 'badext@medtrust.demo',
        password: 'ValidPassword@2026',
        phone: '+91-40-5555-2222',
        address: '101 Main Road',
        cert_file_name: 'payload.html',
      },
    });
    expect(badExt.status).toBe(400);

    // Reject invalid email
    const badEmail = await ctx.request('/api/auth/register-hospital', {
      method: 'POST',
      body: {
        name: 'Bad Email Hospital',
        registration_number: 'TS-REG-9993',
        contact_person: 'Dr. Test',
        email: 'not-an-email',
        password: 'ValidPassword@2026',
        phone: '+91-40-5555-3333',
        address: '102 Main Road',
        cert_file_name: 'cert.pdf',
      },
    });
    expect(badEmail.status).toBe(400);

    // Reject duplicate email
    const dupEmail = await ctx.request('/api/auth/register-hospital', {
      method: 'POST',
      body: {
        name: 'Duplicate Email Hospital',
        registration_number: 'TS-REG-9994',
        contact_person: 'Dr. Dup',
        email: 'sunrise@medtrust.demo',
        password: 'ValidPassword@2026',
        phone: '+91-40-5555-4444',
        address: '103 Main Road',
        cert_file_name: 'cert.pdf',
      },
    });
    expect(dupEmail.status).toBe(409);
  });

  it('completes full hospital onboarding and verification workflow and enforces eligibility boundaries', async () => {
    // 1. Register new hospital (starts as Pending)
    const regRes = await ctx.request('/api/auth/register-hospital', {
      method: 'POST',
      body: {
        name: 'Charminar Care Medical Center',
        registration_number: 'TS-HYD-2026-8841',
        hfr_id: 'IN-TS-884100',
        contact_person: 'Dr. Ayesha Siddiqui',
        email: 'charminar@medtrust.demo',
        password: 'Charminar@2026',
        phone: '+91-40-2345-8841',
        address: '45 Charminar Road',
        city: 'Hyderabad',
        state: 'Telangana',
        postal_code: '500002',
        beds: 160,
        cert_file_name: 'charminar_registration_2026.pdf',
      },
    });
    expect(regRes.status).toBe(201);
    const hospitalId = regRes.data.hospitalId;

    // Newly registered hospital can sign in to view its onboarding status
    const newHosp = await ctx.login('charminar@medtrust.demo', 'Charminar@2026');

    // Add large surplus stock to the unverified hospital
    const addInv = await ctx.request('/api/inventory', {
      method: 'POST',
      token: newHosp.token,
      body: {
        medicine_id: 'MED-001',
        batch_number: 'UNVER-EPI-01',
        manufacturer: 'Cipla',
        available_quantity: 400,
        minimum_required: 50,
        expiry_date: ctx.dbHelpers.daysFromNow(220),
      },
    });
    expect(addInv.status).toBe(201);

    // Unverified hospital is blocked from submitting medicine redistribution requests (403)
    const blockedOutReq = await ctx.request('/api/requests', {
      method: 'POST',
      token: newHosp.token,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: 'MED-003',
        requested_quantity: 20,
        urgency: 'High',
        reason: 'Attempt before verification',
      },
    });
    expect(blockedOutReq.status).toBe(403);

    // Unverified hospital is excluded from AI surplus detection and hospital matching
    const surplusBefore = await ctx.request('/api/ai/surplus', { token: adminToken });
    expect(surplusBefore.data.items.some((s: any) => s.hospital_id === hospitalId)).toBe(false);

    const matchBefore = await ctx.request('/api/ai/matching', { token: adminToken });
    const allCandIdsBefore = matchBefore.data.items.flatMap((m: any) =>
      m.candidates.map((c: any) => c.supplier_hospital_id)
    );
    expect(allCandIdsBefore).not.toContain(hospitalId);

    // Non-reviewers (hospital role) cannot submit verification decisions (403)
    const unauthReview = await ctx.request(`/api/hospitals/${hospitalId}/review`, {
      method: 'POST',
      token: sunriseToken,
      body: { action: 'Approved', comments: 'Unauthorized self-approval attempt' },
    });
    expect(unauthReview.status).toBe(403);

    // 2. Reviewer inspects application & marks Under Review, then Requests Additional Docs, then Approves
    const hospDetail = await ctx.request(`/api/hospitals/${hospitalId}`, { token: reviewerToken });
    expect(hospDetail.status).toBe(200);
    const docId = hospDetail.data.hospital.documents[0].id;

    const docUpdate = await ctx.request(`/api/hospitals/${hospitalId}/documents/${docId}`, {
      method: 'PATCH',
      token: reviewerToken,
      body: { status: 'Verified', reviewer_note: 'Certificate seal verified against registry' },
    });
    expect(docUpdate.status).toBe(200);

    const underReview = await ctx.request(`/api/hospitals/${hospitalId}/review`, {
      method: 'POST',
      token: reviewerToken,
      body: { action: 'Marked Under Review', comments: 'Cross-checking HFR registry ID' },
    });
    expect(underReview.status).toBe(200);
    expect(underReview.data.verification_status).toBe('Under Review');

    const moreDocs = await ctx.request(`/api/hospitals/${hospitalId}/review`, {
      method: 'POST',
      token: reviewerToken,
      body: {
        action: 'Requested Additional Documents',
        comments: 'Please attach cold-chain pharmacy permit',
        missing_docs: ['Pharmacy License'],
      },
    });
    expect(moreDocs.status).toBe(200);
    expect(moreDocs.data.verification_status).toBe('Additional Docs Required');

    const approve = await ctx.request(`/api/hospitals/${hospitalId}/review`, {
      method: 'POST',
      token: reviewerToken,
      body: { action: 'Approved', comments: 'All compliance documents verified and approved.' },
    });
    expect(approve.status).toBe(200);
    expect(approve.data.verification_status).toBe('Verified');

    // 3. Once Verified, hospital CAN submit redistribution requests and appears in AI surplus detection
    const allowedReq = await ctx.request('/api/requests', {
      method: 'POST',
      token: newHosp.token,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: 'MED-003',
        requested_quantity: 20,
        urgency: 'High',
        reason: 'Verified hospital restock request',
      },
    });
    expect(allowedReq.status).toBe(201);

    const surplusAfter = await ctx.request('/api/ai/surplus', { token: adminToken });
    expect(surplusAfter.data.items.some((s: any) => s.hospital_id === hospitalId)).toBe(true);
  });
});
