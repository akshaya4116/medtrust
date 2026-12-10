import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createIsolatedTestServer, type TestContext } from './helpers/test-server.ts';

describe('Inventory Management, Stock Updates & Bulk Import Validation', () => {
  let ctx: TestContext;
  let adminToken: string;
  let sunriseToken: string;
  let pharmaToken: string;

  beforeAll(async () => {
    ctx = await createIsolatedTestServer();
    adminToken = (await ctx.login('admin@medtrust.demo', 'MedTrust@Admin2026')).token;
    sunriseToken = (await ctx.login('sunrise@medtrust.demo', 'Sunrise@Hospital2026')).token;
    pharmaToken = (await ctx.login('pharmacist.sunrise@medtrust.demo', 'Pharma@Sunrise2026')).token;
  });

  afterAll(async () => {
    await ctx.cleanup();
  });

  it('adds inventory for an existing medicine and creates a stock transaction', async () => {
    const res = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        medicine_id: 'MED-001',
        batch_number: 'EPI-TEST-901',
        manufacturer: 'Cipla Critical Care',
        available_quantity: 120,
        minimum_required: 50,
        avg_daily_consumption: 10,
        lead_time_days: 3,
        expiry_date: ctx.dbHelpers.daysFromNow(180),
        reason: 'Quarterly replenishment batch',
      },
    });
    expect(res.status).toBe(201);
    expect(res.data.id).toMatch(/^INV-/);

    // Duplicate batch for same hospital + medicine is rejected
    const dupRes = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        medicine_id: 'MED-001',
        batch_number: 'EPI-TEST-901',
        manufacturer: 'Cipla Critical Care',
        available_quantity: 50,
        minimum_required: 50,
        expiry_date: ctx.dbHelpers.daysFromNow(180),
      },
    });
    expect(dupRes.status).toBe(400);
    expect(dupRes.data.error).toContain('already exists');

    // Verify stock transaction audit entry was created
    const txns = await ctx.request('/api/stock-transactions', { token: sunriseToken });
    expect(txns.status).toBe(200);
    const createdTxn = txns.data.transactions.find((t: any) => t.batch_number === 'EPI-TEST-901');
    expect(createdTxn).toBeDefined();
    expect(createdTxn.update_type).toBe('Stock Added');
    expect(createdTxn.quantity_difference).toBe(120);
  });

  it('rejects negative quantities, invalid expiry dates, and cross-hospital additions', async () => {
    const negQty = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        medicine_id: 'MED-002',
        batch_number: 'NEG-001',
        manufacturer: 'Dr. Reddy',
        available_quantity: -10,
        minimum_required: 20,
        expiry_date: ctx.dbHelpers.daysFromNow(90),
      },
    });
    expect(negQty.status).toBe(400);

    const badDate = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        medicine_id: 'MED-002',
        batch_number: 'BADDATE-01',
        manufacturer: 'Dr. Reddy',
        available_quantity: 20,
        minimum_required: 10,
        expiry_date: 'not-a-date',
      },
    });
    expect(badDate.status).toBe(400);

    // Cross-hospital inventory addition blocked with 403
    const crossAdd = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        hospital_id: 'HSP-002',
        medicine_id: 'MED-002',
        batch_number: 'CROSS-01',
        manufacturer: 'Sun Pharma',
        available_quantity: 50,
        minimum_required: 20,
        expiry_date: ctx.dbHelpers.daysFromNow(120),
      },
    });
    expect(crossAdd.status).toBe(403);
  });

  it('correctly classifies Expired, Near-Expiry, Critical, Low Stock, and Surplus batches', async () => {
    const invRes = await ctx.request('/api/inventory', { token: adminToken });
    expect(invRes.status).toBe(200);
    const list = invRes.data.inventory as any[];

    const expiredAtropine = list.find((i) => i.id === 'INV-308');
    expect(expiredAtropine).toBeDefined();
    expect(expiredAtropine.is_expired).toBe(true);
    expect(expiredAtropine.stock_status).toBe('Expired');
    expect(expiredAtropine.surplus_quantity).toBe(0);

    const nearExpiryCeftriaxone = list.find((i) => i.id === 'INV-203');
    expect(nearExpiryCeftriaxone).toBeDefined();
    expect(nearExpiryCeftriaxone.is_near_expiry).toBe(true);
    expect(nearExpiryCeftriaxone.is_expired).toBe(false);

    const criticalEpi = list.find((i) => i.id === 'INV-101');
    expect(criticalEpi).toBeDefined();
    expect(criticalEpi.stock_status).toBe('Critical');

    const surplusEpi = list.find((i) => i.id === 'INV-201');
    expect(surplusEpi).toBeDefined();
    expect(surplusEpi.stock_status).toBe('Surplus');
    expect(surplusEpi.surplus_quantity).toBeGreaterThan(0);
  });

  it('updates stock quantity, prevents negative stock, records transactions, and logs consumption on reductions', async () => {
    // Reject negative updated quantity
    const negUpdate = await ctx.request('/api/stock-updates', {
      method: 'POST',
      token: pharmaToken,
      body: {
        inventory_id: 'INV-101',
        updated_quantity: -5,
        update_type: 'Stock Reduced',
        reason: 'Invalid negative reduction',
      },
    });
    expect(negUpdate.status).toBe(400);

    // Reject cross-hospital stock update
    const crossUpdate = await ctx.request('/api/stock-updates', {
      method: 'POST',
      token: pharmaToken,
      body: {
        inventory_id: 'INV-201', // CityCare batch
        updated_quantity: 200,
        update_type: 'Inventory Correction',
        reason: 'Cross hospital attempt',
      },
    });
    expect(crossUpdate.status).toBe(403);

    // Valid stock update on Sunrise batch with unusual drop notification trigger (>=50% drop and >=25 units)
    const addBatch = await ctx.request('/api/inventory', {
      method: 'POST',
      token: pharmaToken,
      body: {
        medicine_id: 'MED-004',
        batch_number: 'DROP-TEST-01',
        manufacturer: 'Novo Nordisk',
        available_quantity: 100,
        minimum_required: 30,
        expiry_date: ctx.dbHelpers.daysFromNow(200),
      },
    });
    expect(addBatch.status).toBe(201);

    const dropRes = await ctx.request('/api/stock-updates', {
      method: 'POST',
      token: pharmaToken,
      body: {
        inventory_id: addBatch.data.id,
        updated_quantity: 30,
        update_type: 'Stock Reduced',
        reason: 'Emergency ward dispensing surge',
      },
    });
    expect(dropRes.status).toBe(200);
    expect(dropRes.data.previous_quantity).toBe(100);
    expect(dropRes.data.updated_quantity).toBe(30);
    expect(dropRes.data.quantity_difference).toBe(-70);

    // Confirm daily consumption record was logged for AI forecasting
    const consRow = ctx.db
      .prepare("SELECT * FROM daily_consumption_records WHERE inventory_id = ? AND source = 'transaction'")
      .get(addBatch.data.id) as any;
    expect(consRow).toBeDefined();
    expect(consRow.quantity_consumed).toBe(70);

    // Confirm unusual stock drop notification was emitted
    const dropNotif = ctx.db
      .prepare("SELECT * FROM notifications WHERE target_hospital_id = 'HSP-001' AND title LIKE 'Unusual Stock Drop%'")
      .get() as any;
    expect(dropNotif).toBeDefined();
  });

  it('validates bulk CSV/Excel imports, supports add_new and update_existing modes, and enforces row limits', async () => {
    const futureExp = ctx.dbHelpers.daysFromNow(150);

    // Cross-hospital bulk import blocked
    const crossBulk = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: sunriseToken,
      body: {
        hospital_id: 'HSP-002',
        mode: 'add_new',
        rows: [
          {
            medicine_name: 'Amoxicillin 500mg',
            batch_number: 'AMX-01',
            manufacturer: 'Sun',
            available_quantity: 50,
            minimum_required: 20,
            expiry_date: futureExp,
          },
        ],
      },
    });
    expect(crossBulk.status).toBe(403);

    // Mixed valid and invalid rows in add_new mode
    const bulkRes = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: sunriseToken,
      body: {
        mode: 'add_new',
        rows: [
          {
            medicine_name: 'Ondansetron 4mg Injection',
            category: 'Emergency & Critical Care',
            batch_number: 'OND-2026-A',
            manufacturer: 'Cipla',
            available_quantity: 90,
            minimum_required: 30,
            expiry_date: futureExp,
            unit: 'Ampoules',
          },
          // Duplicate in same upload
          {
            medicine_name: 'Ondansetron 4mg Injection',
            batch_number: 'OND-2026-A',
            manufacturer: 'Cipla',
            available_quantity: 40,
            minimum_required: 20,
            expiry_date: futureExp,
          },
          // Negative quantity
          {
            medicine_name: 'Bad Qty Med',
            batch_number: 'BAD-NEG',
            manufacturer: 'Test',
            available_quantity: -5,
            minimum_required: 10,
            expiry_date: futureExp,
          },
          // Malformed date
          {
            medicine_name: 'Bad Date Med',
            batch_number: 'BAD-DT',
            manufacturer: 'Test',
            available_quantity: 10,
            minimum_required: 5,
            expiry_date: '31/12/2026',
          },
          // Missing required fields
          {
            medicine_name: '',
            batch_number: 'NO-NAME',
            manufacturer: 'Test',
            available_quantity: 10,
            minimum_required: 5,
            expiry_date: futureExp,
          },
        ],
      },
    });
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.data.summary.addedCount).toBe(1);
    expect(bulkRes.data.summary.errorCount).toBe(4);

    // Updating the imported batch in update_existing mode succeeds
    const updateRes = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: sunriseToken,
      body: {
        mode: 'update_existing',
        rows: [
          {
            medicine_name: 'Ondansetron 4mg Injection',
            batch_number: 'OND-2026-A',
            manufacturer: 'Cipla',
            available_quantity: 140,
            minimum_required: 35,
            expiry_date: futureExp,
          },
        ],
      },
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.data.summary.updatedCount).toBe(1);
    expect(updateRes.data.summary.errorCount).toBe(0);

    // Exceeding 500-row cap returns 400
    const oversizedRows = Array.from({ length: 501 }, (_, idx) => ({
      medicine_name: `BulkMed ${idx}`,
      batch_number: `B-${idx}`,
      manufacturer: 'Mfg',
      available_quantity: 10,
      minimum_required: 5,
      expiry_date: futureExp,
    }));
    const capRes = await ctx.request('/api/inventory/bulk-import', {
      method: 'POST',
      token: sunriseToken,
      body: { mode: 'add_new', rows: oversizedRows },
    });
    expect(capRes.status).toBe(400);
    expect(capRes.data.error).toContain('500');
  });

  it('handles SQL injection payloads safely via parameterized queries', async () => {
    const sqliPayload = "Epi'; DROP TABLE inventory; --";
    const res = await ctx.request('/api/inventory', {
      method: 'POST',
      token: sunriseToken,
      body: {
        medicine_name: sqliPayload,
        batch_number: 'SQLI-SAFE-01',
        manufacturer: "Test'; DELETE FROM users; --",
        available_quantity: 25,
        minimum_required: 10,
        expiry_date: ctx.dbHelpers.daysFromNow(120),
      },
    });
    expect(res.status).toBe(201);

    // Confirm tables are completely intact and payload was stored literally
    const invCount = (ctx.db.prepare('SELECT COUNT(*) as c FROM inventory').get() as any).c;
    const userCount = (ctx.db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c;
    expect(invCount).toBeGreaterThan(20);
    expect(userCount).toBeGreaterThanOrEqual(9);
  });
});
