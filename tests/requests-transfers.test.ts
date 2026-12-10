import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

describe('Medicine Requests & Atomic Transfer Settlement Workflows', () => {
  let ctx: TestContext;
  let adminToken: string;
  let sunriseToken: string;
  let citycareToken: string;
  let greenlifeToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    adminToken = (await ctx.login('admin@medtrust.demo', 'MedTrust@Admin2026')).token;
    sunriseToken = (await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026')).token;
    citycareToken = (await ctx.login('citycare@medtrust.demo', 'CityCare@Hospital2026')).token;
    greenlifeToken = (await ctx.login('greenlife@medtrust.demo', 'GreenLife@Hospital2026')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('blocks self-requests and requests involving unverified hospitals', async () => {
    const selfReq = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-001',
        medicine_id: 'MED-001',
        requested_quantity: 20,
        urgency: 'High',
        reason: 'Self request test',
      },
    });
    expect(selfReq.status).toBe(400);

    // HSP-004 is Pending (unverified)
    const unverifiedSupplier = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-004',
        medicine_id: 'MED-001',
        requested_quantity: 20,
        urgency: 'High',
        reason: 'Request to unverified hospital',
      },
    });
    expect(unverifiedSupplier.status).toBe(400);
  });

  it('supports Mark Under Review, Suggest Quantity, Reject, and requester Cancel actions with synchronized status', async () => {
    // 1. Create request from Sunrise (HSP-001) to CityCare (HSP-002)
    const createRes = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: 'MED-001',
        requested_quantity: 35,
        urgency: 'High',
        reason: 'ICU evening shift shortage buffer',
      },
    });
    expect(createRes.status).toBe(201);
    const reqId = createRes.data.id;

    // Visible in Sunrise outgoing and CityCare incoming
    const outRes = await ctx.request('/api/requests?scope=outgoing', { token: sunriseToken });
    expect(outRes.data.requests.some((r: any) => r.id === reqId)).toBe(true);
    const inRes = await ctx.request('/api/requests?scope=incoming', { token: citycareToken });
    expect(inRes.data.requests.some((r: any) => r.id === reqId)).toBe(true);

    // Requester cannot accept their own request
    const selfAccept = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: sunriseToken,
      body: { action: 'Accept' },
    });
    expect(selfAccept.status).toBe(400);

    // Supplier marks under review & suggests alternative quantity
    const reviewRes = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Mark Under Review', note: 'Checking ICU vault' },
    });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.data.status).toBe('Under Review');

    const suggestRes = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Suggest Quantity', suggested_quantity: 25, note: 'Can spare 25 immediately' },
    });
    expect(suggestRes.status).toBe(200);
    expect(suggestRes.data.status).toBe('Under Review');

    // Supplier rejects request
    const rejectRes = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Reject', note: 'Local trauma surge prevented transfer' },
    });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.data.status).toBe('Rejected');

    // Cannot act on an already processed request
    const reAct = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Accept' },
    });
    expect(reAct.status).toBe(400);

    // 2. Requester Cancel flow
    const cancelCreate = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: 'MED-003',
        requested_quantity: 20,
        urgency: 'Routine',
        reason: 'Ward restock',
      },
    });
    expect(cancelCreate.status).toBe(201);

    // Supplier cannot cancel requester's request
    const supplierCancel = await ctx.request(`/api/requests/${cancelCreate.data.id}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Cancel' },
    });
    expect(supplierCancel.status).toBe(400);

    // Requester cancels cleanly
    const reqCancel = await ctx.request(`/api/requests/${cancelCreate.data.id}/action`, {
      method: 'POST',
      token: sunriseToken,
      body: { action: 'Cancel', note: 'Distributor delivered directly' },
    });
    expect(reqCancel.status).toBe(200);
    expect(reqCancel.data.status).toBe('Cancelled');
  });

  it('executes full end-to-end Partial Accept → Dispatch → Delivery with atomic sender deduction, receiver credit, and duplicate-delivery prevention', async () => {
    // Capture sender (CityCare INV-201, MED-001 Epinephrine) stock before transfer
    const senderBefore = ctx.db.prepare('SELECT available_quantity, batch_number FROM inventory WHERE id = ?').get('INV-201') as any;
    expect(senderBefore.available_quantity).toBeGreaterThanOrEqual(100);

    // Capture receiver (Sunrise HSP-001) existing stock of same batch (likely none initially)
    const receiverBatchBefore = ctx.db
      .prepare('SELECT available_quantity FROM inventory WHERE hospital_id = ? AND medicine_id = ? AND batch_number = ?')
      .get('HSP-001', 'MED-001', senderBefore.batch_number) as any;
    const recvQtyBefore = receiverBatchBefore ? Number(receiverBatchBefore.available_quantity) : 0;

    // 1. Sunrise requests 60 ampoules of MED-001 from CityCare
    const reqRes = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: 'MED-001',
        inventory_id: 'INV-201',
        requested_quantity: 60,
        urgency: 'Critical',
        reason: 'Emergency trauma restock',
      },
    });
    expect(reqRes.status).toBe(201);
    const reqId = reqRes.data.id;

    // 2. CityCare partially accepts 40 ampoules → creates transfer record automatically
    const acceptRes = await ctx.request(`/api/requests/${reqId}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Partially Accept', approved_quantity: 40, note: 'Dispatching 40 immediately' },
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.data.status).toBe('Partially Accepted');
    expect(acceptRes.data.transferId).toMatch(/^TRF-/);
    const transferId = acceptRes.data.transferId;

    // Sender stock should NOT be deducted before delivery confirmation
    const senderMid = ctx.db.prepare('SELECT available_quantity FROM inventory WHERE id = ?').get('INV-201') as any;
    expect(senderMid.available_quantity).toBe(senderBefore.available_quantity);

    // 3. Receiver cannot advance dispatch statuses
    const recvDispatchAttempt = await ctx.request(`/api/transfers/${transferId}/status`, {
      method: 'PATCH',
      token: sunriseToken,
      body: { status: 'Dispatched' },
    });
    expect(recvDispatchAttempt.status).toBe(400);

    // 4. Sender advances transfer lifecycle: Preparing → Dispatched → In Transit
    for (const status of ['Preparing', 'Ready for Dispatch', 'Dispatched', 'In Transit']) {
      const step = await ctx.request(`/api/transfers/${transferId}/status`, {
        method: 'PATCH',
        token: citycareToken,
        body: { status, note: `Stage ${status}` },
      });
      expect(step.status).toBe(200);
      expect(step.data.status).toBe(status);
    }

    // 5. Sender cannot self-confirm Delivered
    const senderDeliverAttempt = await ctx.request(`/api/transfers/${transferId}/status`, {
      method: 'PATCH',
      token: citycareToken,
      body: { status: 'Delivered' },
    });
    expect(senderDeliverAttempt.status).toBe(400);

    // 6. Receiver confirms Delivered → atomic settlement occurs
    const deliverRes = await ctx.request(`/api/transfers/${transferId}/status`, {
      method: 'PATCH',
      token: sunriseToken,
      body: { status: 'Delivered', note: 'Cold-chain intact, 40 ampoules received' },
    });
    expect(deliverRes.status).toBe(200);
    expect(deliverRes.data.status).toBe('Delivered');

    // Verify exact sender deduction
    const senderAfter = ctx.db.prepare('SELECT available_quantity FROM inventory WHERE id = ?').get('INV-201') as any;
    expect(senderAfter.available_quantity).toBe(senderBefore.available_quantity - 40);

    // Verify exact receiver credit
    const receiverAfter = ctx.db
      .prepare('SELECT available_quantity FROM inventory WHERE hospital_id = ? AND medicine_id = ? AND batch_number = ?')
      .get('HSP-001', 'MED-001', senderBefore.batch_number) as any;
    expect(receiverAfter).toBeDefined();
    expect(receiverAfter.available_quantity).toBe(recvQtyBefore + 40);

    // Verify paired stock transactions (Medicine Dispatched + Medicine Received)
    const trfTxns = ctx.db
      .prepare('SELECT hospital_id, update_type, quantity_difference FROM stock_transactions WHERE related_transfer_id = ?')
      .all(transferId) as any[];
    expect(trfTxns).toHaveLength(2);
    expect(trfTxns).toContainEqual({
      hospital_id: 'HSP-002',
      update_type: 'Medicine Dispatched',
      quantity_difference: -40,
    });
    expect(trfTxns).toContainEqual({
      hospital_id: 'HSP-001',
      update_type: 'Medicine Received',
      quantity_difference: 40,
    });

    // 7. Duplicate delivery confirmation is strictly prevented (idempotency guard)
    const duplicateDeliver = await ctx.request(`/api/transfers/${transferId}/status`, {
      method: 'PATCH',
      token: sunriseToken,
      body: { status: 'Delivered' },
    });
    expect(duplicateDeliver.status).toBe(400);

    // Confirm no double deduction occurred
    const senderFinal = ctx.db.prepare('SELECT available_quantity FROM inventory WHERE id = ?').get('INV-201') as any;
    expect(senderFinal.available_quantity).toBe(senderBefore.available_quantity - 40);
  });

  it('prevents transferring expired batches and rolls back transaction atomically if sender stock becomes insufficient before delivery', async () => {
    // 1. Expired batch cannot be approved for transfer (GreenLife INV-308 is expired Atropine)
    const expReq = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-003',
        medicine_id: 'MED-012',
        inventory_id: 'INV-308',
        requested_quantity: 5,
        urgency: 'High',
        reason: 'Attempt to request expired batch',
      },
    });
    expect(expReq.status).toBe(201);

    const expAccept = await ctx.request(`/api/requests/${expReq.data.id}/action`, {
      method: 'POST',
      token: greenlifeToken,
      body: { action: 'Accept' },
    });
    expect(expAccept.status).toBe(400);
    expect(expAccept.data.error).toContain('Expired');

    // 2. Rollback test: create a fresh batch at CityCare, approve transfer, then deplete sender stock before delivery
    const batchAdd = await ctx.request('/api/inventory', {
      method: 'POST',
      token: citycareToken,
      body: {
        medicine_name: 'Rollback Test Saline 500ml',
        batch_number: 'RB-TEST-01',
        manufacturer: 'Baxter',
        available_quantity: 60,
        minimum_required: 10,
        expiry_date: ctx.dbHelpers.daysFromNow(180),
      },
    });
    expect(batchAdd.status).toBe(201);
    const invRow = ctx.db.prepare('SELECT * FROM inventory WHERE id = ?').get(batchAdd.data.id) as any;

    const rbReq = await ctx.request('/api/requests', {
      method: 'POST',
      token: sunriseToken,
      body: {
        supplier_hospital_id: 'HSP-002',
        medicine_id: invRow.medicine_id,
        inventory_id: invRow.id,
        requested_quantity: 40,
        urgency: 'High',
        reason: 'Rollback test transfer',
      },
    });
    expect(rbReq.status).toBe(201);

    const rbAccept = await ctx.request(`/api/requests/${rbReq.data.id}/action`, {
      method: 'POST',
      token: citycareToken,
      body: { action: 'Accept' },
    });
    expect(rbAccept.status).toBe(200);
    const rbTransferId = rbAccept.data.transferId;

    // Deplete CityCare batch to 10 units before delivery confirmation
    const deplete = await ctx.request('/api/stock-updates', {
      method: 'POST',
      token: citycareToken,
      body: {
        inventory_id: invRow.id,
        updated_quantity: 10,
        update_type: 'Stock Reduced',
        reason: 'Emergency local consumption',
      },
    });
    expect(deplete.status).toBe(200);

    const txnCountBefore = (ctx.db.prepare('SELECT COUNT(*) as c FROM stock_transactions').get() as any).c;

    // Delivery attempt must fail and roll back cleanly
    const failedDeliver = await ctx.request(`/api/transfers/${rbTransferId}/status`, {
      method: 'PATCH',
      token: sunriseToken,
      body: { status: 'Delivered' },
    });
    expect(failedDeliver.status).toBe(400);
    expect(failedDeliver.data.error).toContain('insufficient');

    // Verify transfer stays unsettled, sender stock remains 10, receiver got nothing, and no partial transaction was written
    const trfAfter = ctx.db.prepare('SELECT status, inventory_settled FROM transfers WHERE id = ?').get(rbTransferId) as any;
    expect(trfAfter.status).toBe('Accepted');
    expect(trfAfter.inventory_settled).toBe(0);

    const senderAfter = ctx.db.prepare('SELECT available_quantity FROM inventory WHERE id = ?').get(invRow.id) as any;
    expect(senderAfter.available_quantity).toBe(10);

    const receiverRow = ctx.db
      .prepare('SELECT * FROM inventory WHERE hospital_id = ? AND batch_number = ?')
      .get('HSP-001', 'RB-TEST-01');
    expect(receiverRow).toBeUndefined();

    const txnCountAfter = (ctx.db.prepare('SELECT COUNT(*) as c FROM stock_transactions').get() as any).c;
    expect(txnCountAfter).toBe(txnCountBefore);
  });
});
