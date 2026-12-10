import { db, generateId } from './db.ts';

/**
 * Safe, strictly additive migrations for MedTrust AI Intelligence.
 * Never drops, alters, or deletes any existing tables or records.
 */
export function initAiSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_consumption_records (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
      inventory_id TEXT,
      record_date TEXT NOT NULL,
      quantity_consumed REAL NOT NULL CHECK(quantity_consumed >= 0),
      closing_stock INTEGER,
      source TEXT NOT NULL DEFAULT 'transaction',
      notes TEXT,
      recorded_by_name TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(hospital_id, medicine_id, record_date, source)
    );

    CREATE INDEX IF NOT EXISTS idx_dcr_hosp_med_date
      ON daily_consumption_records(hospital_id, medicine_id, record_date);

    CREATE TABLE IF NOT EXISTS inventory_snapshots (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
      inventory_id TEXT NOT NULL,
      snapshot_date TEXT NOT NULL,
      available_quantity INTEGER NOT NULL,
      minimum_required INTEGER NOT NULL,
      expiry_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(inventory_id, snapshot_date)
    );

    CREATE INDEX IF NOT EXISTS idx_snap_hosp_date
      ON inventory_snapshots(hospital_id, snapshot_date);

    CREATE TABLE IF NOT EXISTS ai_insights_history (
      id TEXT PRIMARY KEY,
      scope_hospital_id TEXT,
      module TEXT NOT NULL,
      medicine_id TEXT,
      hospital_id TEXT,
      risk_level TEXT,
      method TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_by_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_insights_created
      ON ai_insights_history(created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      hospital_id TEXT,
      role TEXT NOT NULL,
      message TEXT NOT NULL,
      grounding_meta_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_conv_user
      ON ai_conversations(user_id, created_at ASC);
  `);

  syncRealConsumptionFromTransactions();
  captureDailyInventorySnapshots();
}

/**
 * Derives authentic consumption records from existing stock_transactions
 * (Stock Reduced / Medicine Dispatched) without fabricating any data.
 */
export function syncRealConsumptionFromTransactions(): void {
  const txns = db
    .prepare(
      `SELECT hospital_id, medicine_id, inventory_id, substr(created_at, 1, 10) as record_date,
              SUM(ABS(quantity_difference)) as qty_consumed,
              MAX(updated_quantity) as closing_stock,
              MAX(updated_by_name) as actor
       FROM stock_transactions
       WHERE update_type IN ('Stock Reduced', 'Medicine Dispatched')
         AND quantity_difference < 0
       GROUP BY hospital_id, medicine_id, substr(created_at, 1, 10)`
    )
    .all() as any[];

  const upsert = db.prepare(`
    INSERT INTO daily_consumption_records (
      id, hospital_id, medicine_id, inventory_id, record_date, quantity_consumed,
      closing_stock, source, notes, recorded_by_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transaction', 'Derived from stock transaction ledger', ?, ?)
    ON CONFLICT(hospital_id, medicine_id, record_date, source)
    DO UPDATE SET
      quantity_consumed = excluded.quantity_consumed,
      closing_stock = excluded.closing_stock,
      recorded_by_name = excluded.recorded_by_name
  `);

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const row of txns) {
      upsert.run(
        generateId('DCR'),
        row.hospital_id,
        row.medicine_id,
        row.inventory_id || null,
        row.record_date,
        Number(row.qty_consumed),
        row.closing_stock != null ? Number(row.closing_stock) : null,
        row.actor || 'System Sync',
        now
      );
    }
  });
  tx();
}

/**
 * Captures today's point-in-time inventory snapshot for longitudinal forecasting.
 */
export function captureDailyInventorySnapshots(): void {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const rows = db
    .prepare('SELECT id, hospital_id, medicine_id, available_quantity, minimum_required, expiry_date FROM inventory')
    .all() as any[];

  const upsert = db.prepare(`
    INSERT INTO inventory_snapshots (
      id, hospital_id, medicine_id, inventory_id, snapshot_date,
      available_quantity, minimum_required, expiry_date, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(inventory_id, snapshot_date)
    DO UPDATE SET
      available_quantity = excluded.available_quantity,
      minimum_required = excluded.minimum_required,
      expiry_date = excluded.expiry_date
  `);

  const tx = db.transaction(() => {
    for (const r of rows) {
      upsert.run(
        generateId('SNP'),
        r.hospital_id,
        r.medicine_id,
        r.id,
        today,
        r.available_quantity,
        r.minimum_required,
        r.expiry_date,
        now
      );
    }
  });
  tx();
}

/**
 * Records a single real stock reduction or consumption event immediately.
 */
export function recordConsumptionEntry(params: {
  hospitalId: string;
  medicineId: string;
  inventoryId?: string | null;
  recordDate: string;
  quantityConsumed: number;
  closingStock?: number | null;
  source: 'transaction' | 'manual_log' | 'sample_baseline';
  notes?: string | null;
  recordedByName: string;
}): void {
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      `SELECT id, quantity_consumed FROM daily_consumption_records
       WHERE hospital_id = ? AND medicine_id = ? AND record_date = ? AND source = ?`
    )
    .get(params.hospitalId, params.medicineId, params.recordDate, params.source) as any;

  if (existing && params.source === 'transaction') {
    db.prepare(
      `UPDATE daily_consumption_records
       SET quantity_consumed = quantity_consumed + ?, closing_stock = COALESCE(?, closing_stock), recorded_by_name = ?
       WHERE id = ?`
    ).run(params.quantityConsumed, params.closingStock ?? null, params.recordedByName, existing.id);
  } else if (existing) {
    db.prepare(
      `UPDATE daily_consumption_records
       SET quantity_consumed = ?, closing_stock = COALESCE(?, closing_stock), notes = COALESCE(?, notes), recorded_by_name = ?
       WHERE id = ?`
    ).run(
      params.quantityConsumed,
      params.closingStock ?? null,
      params.notes ?? null,
      params.recordedByName,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO daily_consumption_records (
        id, hospital_id, medicine_id, inventory_id, record_date, quantity_consumed,
        closing_stock, source, notes, recorded_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      generateId('DCR'),
      params.hospitalId,
      params.medicineId,
      params.inventoryId || null,
      params.recordDate,
      params.quantityConsumed,
      params.closingStock ?? null,
      params.source,
      params.notes || null,
      params.recordedByName,
      now
    );
  }
}

/**
 * Opt-in helper to load clearly labelled sample historical consumption test data
 * for selected existing hospital-medicine pairs (strictly marked source = 'sample_baseline').
 * Leaves other medicines untouched so insufficient-data handling remains visible and testable.
 */
export function loadLabelledSampleConsumptionHistory(actorName: string): { insertedCount: number; seriesCount: number } {
  const today = new Date();
  const formatDay = (daysBack: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() - daysBack);
    return d.toISOString().slice(0, 10);
  };

  // Pick a curated subset of real existing inventory pairs across the 3 verified demo hospitals
  // Deliberately leaves several medicines without 3+ days of data to preserve honest insufficient-data cases
  const seriesDefinitions: {
    hospital_id: string;
    medicine_id: string;
    dailyPattern: number[]; // 10 days oldest -> newest
  }[] = [
    // Sunrise: Epinephrine (critical stock 18, rising trauma surge)
    { hospital_id: 'HSP-001', medicine_id: 'MED-001', dailyPattern: [8, 9, 10, 9, 11, 12, 11, 13, 14, 15] },
    // Sunrise: Meropenem (low stock 38, steady demand)
    { hospital_id: 'HSP-001', medicine_id: 'MED-004', dailyPattern: [9, 10, 8, 11, 10, 12, 11, 10, 12, 11] },
    // Sunrise: Paracetamol IV (surplus 420, stable demand)
    { hospital_id: 'HSP-001', medicine_id: 'MED-006', dailyPattern: [24, 22, 25, 26, 23, 24, 25, 22, 24, 23] },
    // Sunrise: Enoxaparin (near-expiry surplus 190, moderate demand)
    { hospital_id: 'HSP-001', medicine_id: 'MED-007', dailyPattern: [8, 7, 9, 8, 7, 8, 9, 8, 7, 8] },
    // CityCare: Epinephrine (large surplus 310, steady demand)
    { hospital_id: 'HSP-002', medicine_id: 'MED-001', dailyPattern: [12, 11, 13, 12, 10, 11, 12, 13, 11, 12] },
    // CityCare: Insulin Glargine (low stock 42, rising demand)
    { hospital_id: 'HSP-002', medicine_id: 'MED-002', dailyPattern: [10, 11, 12, 11, 13, 12, 14, 13, 15, 14] },
    // CityCare: Ceftriaxone IV (near-expiry surplus 280)
    { hospital_id: 'HSP-002', medicine_id: 'MED-003', dailyPattern: [14, 15, 13, 16, 14, 15, 13, 14, 15, 14] },
    // CityCare: Enoxaparin (critical stock 28, steady cardiac demand)
    { hospital_id: 'HSP-002', medicine_id: 'MED-007', dailyPattern: [10, 11, 10, 12, 11, 12, 13, 11, 12, 13] },
    // GreenLife: Insulin Glargine (surplus 210)
    { hospital_id: 'HSP-003', medicine_id: 'MED-002', dailyPattern: [7, 8, 6, 7, 8, 7, 6, 8, 7, 7] },
    // GreenLife: Ceftriaxone IV (critical stock 34, rising ward use)
    { hospital_id: 'HSP-003', medicine_id: 'MED-003', dailyPattern: [11, 12, 13, 12, 14, 13, 15, 14, 16, 15] },
  ];

  let insertedCount = 0;
  let seriesCount = 0;

  const tx = db.transaction(() => {
    for (const s of seriesDefinitions) {
      const inv = db
        .prepare('SELECT id, available_quantity FROM inventory WHERE hospital_id = ? AND medicine_id = ? LIMIT 1')
        .get(s.hospital_id, s.medicine_id) as any;
      if (!inv) continue;
      seriesCount++;
      s.dailyPattern.forEach((qty, idx) => {
        const daysBack = s.dailyPattern.length - idx;
        recordConsumptionEntry({
          hospitalId: s.hospital_id,
          medicineId: s.medicine_id,
          inventoryId: inv.id,
          recordDate: formatDay(daysBack),
          quantityConsumed: qty,
          closingStock: inv.available_quantity,
          source: 'sample_baseline',
          notes: 'Clearly labelled sample historical consumption test series for forecasting demonstration',
          recordedByName: actorName,
        });
        insertedCount++;
      });
    }
  });
  tx();

  return { insertedCount, seriesCount };
}
