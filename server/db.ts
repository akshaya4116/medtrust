import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

function resolveDbPath(): string {
  const envPath = process.env.MEDTRUST_DB_PATH?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  const localPath = path.resolve(process.cwd(), 'medtrust.db');
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return localPath;
  } catch {
    return path.join(os.tmpdir(), 'medtrust.db');
  }
}

const DB_PATH = resolveDbPath();
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function generateId(prefix: string): string {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  const stamp = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}-${stamp}${rand}`;
}

export function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function hoursAgo(hours: number): string {
  const d = new Date(Date.now() - hours * 3600 * 1000);
  return d.toISOString();
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hospitals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      logo_url TEXT,
      registration_number TEXT NOT NULL,
      hfr_id TEXT,
      contact_person TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      postal_code TEXT NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      beds INTEGER NOT NULL DEFAULT 100,
      facilities_json TEXT NOT NULL DEFAULT '[]',
      verification_status TEXT NOT NULL DEFAULT 'Pending',
      account_status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      designation TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL,
      is_primary_admin INTEGER NOT NULL DEFAULT 0,
      hospital_id TEXT REFERENCES hospitals(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      avatar_url TEXT,
      permissions_json TEXT NOT NULL DEFAULT '[]',
      notification_prefs_json TEXT NOT NULL DEFAULT '{"requests":true,"transfers":true,"lowStock":true,"expiry":true,"verifications":true}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hospital_documents (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      pages_json TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Submitted',
      reviewer_note TEXT
    );

    CREATE TABLE IF NOT EXISTS hospital_reviews (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      reviewer_id TEXT NOT NULL,
      reviewer_name TEXT NOT NULL,
      action TEXT NOT NULL,
      comments TEXT NOT NULL,
      missing_docs_json TEXT NOT NULL DEFAULT '[]',
      mismatches_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medicines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      generic_name TEXT NOT NULL,
      category TEXT NOT NULL,
      dosage_form TEXT NOT NULL,
      strength TEXT NOT NULL,
      unit TEXT NOT NULL,
      is_essential INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      medicine_id TEXT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
      batch_number TEXT NOT NULL,
      manufacturer TEXT NOT NULL,
      available_quantity INTEGER NOT NULL CHECK(available_quantity >= 0),
      minimum_required INTEGER NOT NULL CHECK(minimum_required >= 0),
      avg_daily_consumption REAL NOT NULL DEFAULT 8,
      lead_time_days INTEGER NOT NULL DEFAULT 4,
      expiry_date TEXT NOT NULL,
      last_updated_at TEXT NOT NULL,
      last_updated_by TEXT,
      UNIQUE(hospital_id, medicine_id, batch_number)
    );

    CREATE TABLE IF NOT EXISTS stock_transactions (
      id TEXT PRIMARY KEY,
      hospital_id TEXT NOT NULL REFERENCES hospitals(id) ON DELETE CASCADE,
      inventory_id TEXT,
      medicine_id TEXT NOT NULL,
      medicine_name TEXT NOT NULL,
      medicine_category TEXT NOT NULL,
      batch_number TEXT NOT NULL,
      manufacturer TEXT NOT NULL,
      previous_quantity INTEGER NOT NULL,
      updated_quantity INTEGER NOT NULL,
      quantity_difference INTEGER NOT NULL,
      expiry_date TEXT NOT NULL,
      update_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      supporting_doc TEXT,
      updated_by_id TEXT NOT NULL,
      updated_by_name TEXT NOT NULL,
      related_request_id TEXT,
      related_transfer_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS medicine_requests (
      id TEXT PRIMARY KEY,
      requester_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
      supplier_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
      medicine_id TEXT NOT NULL REFERENCES medicines(id),
      inventory_id TEXT,
      requested_quantity INTEGER NOT NULL CHECK(requested_quantity > 0),
      approved_quantity INTEGER,
      suggested_quantity INTEGER,
      urgency TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      supplier_note TEXT,
      created_by_id TEXT NOT NULL,
      created_by_name TEXT NOT NULL,
      action_history_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transfers (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES medicine_requests(id),
      sender_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
      receiver_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
      medicine_id TEXT NOT NULL REFERENCES medicines(id),
      source_inventory_id TEXT NOT NULL,
      batch_number TEXT NOT NULL,
      manufacturer TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      status TEXT NOT NULL,
      responsible_pharmacist_id TEXT,
      responsible_pharmacist_name TEXT,
      notes TEXT,
      inventory_settled INTEGER NOT NULL DEFAULT 0,
      timeline_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      target_role TEXT,
      target_hospital_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      related_hospital_name TEXT,
      related_id TEXT,
      link_route TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      hospital_id TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL,
      designation TEXT NOT NULL,
      role TEXT NOT NULL,
      permissions_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Pending',
      invited_by_id TEXT NOT NULL,
      invited_by_name TEXT NOT NULL,
      user_id TEXT,
      temp_password_hint TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'Info',
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

const ALL_PERMS = [
  'dashboard_access',
  'view_hospitals',
  'edit_hospitals',
  'manage_pharmacists',
  'view_inventory',
  'edit_inventory',
  'view_requests',
  'manage_transfers',
  'view_maps',
  'view_reports',
  'export_reports',
  'manage_announcements',
  'view_activity_logs',
  'manage_team',
];

/**
 * Applies optional production credential overrides from server-side environment
 * variables without resetting or deleting any existing database records.
 * When unset (local development), seeded demo accounts remain unchanged.
 */
function applyProductionCredentialOverrides(): void {
  const prodAdminPwd = process.env.MEDTRUST_ADMIN_PASSWORD?.trim();
  if (prodAdminPwd && prodAdminPwd.length >= 12) {
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = 'USR-ADM-001' AND role = 'admin'`).run(
      hashPassword(prodAdminPwd)
    );
  }
  const prodReviewerPwd = process.env.MEDTRUST_REVIEWER_PASSWORD?.trim();
  if (prodReviewerPwd && prodReviewerPwd.length >= 12) {
    db.prepare(`UPDATE users SET password_hash = ? WHERE role = 'reviewer'`).run(
      hashPassword(prodReviewerPwd)
    );
  }
}

export function seedDemoData(): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  if (existingUsers.count > 0) {
    applyProductionCredentialOverrides();
    return;
  }

  const certImage = '/src/assets/images/hospital_cert_sample_1796876815132.jpg';
  const adminAvatar = '/src/assets/images/avatar_admin_director_1796876816092.jpg';

  const seed = db.transaction(() => {
    // 1. Seed Hospitals (Hyderabad demo network)
    const insertHospital = db.prepare(`
      INSERT INTO hospitals (
        id, name, logo_url, registration_number, hfr_id, contact_person, email, phone,
        address, city, state, postal_code, latitude, longitude, beds, facilities_json,
        verification_status, account_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const hospitals = [
      [
        'HSP-001',
        'Sunrise Multi-Specialty Hospital',
        null,
        'TS-HYD-CLIN-2019-4412',
        'IN3610004412',
        'Dr. Rajeshwar Reddy',
        'sunrise@medtrust.demo',
        '+91 40 2335 8410',
        'Road No. 12, Banjara Hills',
        'Hyderabad',
        'Telangana',
        '500034',
        17.4156,
        78.4347,
        320,
        JSON.stringify(['24x7 Emergency & Trauma', 'ICU (48 Beds)', 'Cold-Chain Central Pharmacy', 'Cardiac Care', 'NICU']),
        'Verified',
        'Active',
        hoursAgo(720),
        hoursAgo(6),
      ],
      [
        'HSP-002',
        'CityCare General Hospital',
        null,
        'TS-HYD-CLIN-2017-2189',
        'IN3610002189',
        'Dr. Sunita Deshmukh',
        'citycare@medtrust.demo',
        '+91 40 2311 6720',
        'Plot 44, Jubilee Hills Checkpost Road',
        'Hyderabad',
        'Telangana',
        '500033',
        17.4326,
        78.4071,
        450,
        JSON.stringify(['Multi-Organ ICU', '24x7 Central Pharmacy', 'Emergency & Burns', 'Oncology Wing', 'Blood Bank']),
        'Verified',
        'Active',
        hoursAgo(900),
        hoursAgo(4),
      ],
      [
        'HSP-003',
        'GreenLife Medical Center',
        null,
        'TS-HYD-CLIN-2020-6034',
        'IN3610006034',
        'Dr. Pradeep Varma',
        'greenlife@medtrust.demo',
        '+91 40 2784 3190',
        'SP Road, Begumpet-Secunderabad Corridor',
        'Hyderabad',
        'Telangana',
        '500003',
        17.4435,
        78.4983,
        240,
        JSON.stringify(['General Medicine', 'Maternity & Pediatrics', 'Cold-Chain Pharmacy', 'Emergency Care', 'Dialysis Unit']),
        'Verified',
        'Active',
        hoursAgo(640),
        hoursAgo(8),
      ],
      [
        'HSP-004',
        'Deccan Heart & Trauma Institute',
        null,
        'TS-HYD-CLIN-2026-8821',
        'IN3610008821',
        'Dr. Farhan Siddiqui',
        'admin@deccanheart.demo',
        '+91 40 2776 5511',
        'Greenlands Circle, Begumpet',
        'Hyderabad',
        'Telangana',
        '500016',
        17.4368,
        78.4596,
        180,
        JSON.stringify(['Cardiac ICU', 'Trauma Center', '24x7 Pharmacy', 'Cath Lab']),
        'Pending',
        'Active',
        hoursAgo(36),
        hoursAgo(36),
      ],
      [
        'HSP-005',
        'Charminar Care & Maternity Hospital',
        null,
        'TS-HYD-CLIN-2026-8904',
        'IN3610008904',
        'Dr. Ayesha Begum',
        'ops@charminarcare.demo',
        '+91 40 2353 9102',
        'Pillar 18, Mehdipatnam Main Road',
        'Hyderabad',
        'Telangana',
        '500028',
        17.395,
        78.44,
        110,
        JSON.stringify(['Obstetrics & Gynecology', 'NICU', 'In-House Pharmacy']),
        'Under Review',
        'Active',
        hoursAgo(62),
        hoursAgo(14),
      ],
      [
        'HSP-006',
        'Gachibowli Lifeline Hospital',
        null,
        'TS-HYD-CLIN-2026-8750',
        'IN3610008750',
        'Dr. Harish Chandra',
        'director@lifelinehyd.demo',
        '+91 40 2300 4490',
        'Financial District Road, Gachibowli',
        'Hyderabad',
        'Telangana',
        '500032',
        17.4401,
        78.3489,
        210,
        JSON.stringify(['Emergency Medicine', 'Orthopedics', 'Central Pharmacy']),
        'Additional Docs Required',
        'Active',
        hoursAgo(110),
        hoursAgo(20),
      ],
      [
        'HSP-007',
        'Kukatpally Community Health Center',
        null,
        'TS-HYD-CLIN-2021-7120',
        null,
        'Dr. Madhavi Latha',
        'contact@kukatpallychc.demo',
        '+91 40 2305 1140',
        'KPHB Phase 3, Kukatpally',
        'Hyderabad',
        'Telangana',
        '500072',
        17.4948,
        78.3996,
        95,
        JSON.stringify(['Primary Care', 'Outpatient Pharmacy']),
        'Rejected',
        'Deactivated',
        hoursAgo(190),
        hoursAgo(48),
      ],
    ];

    for (const h of hospitals) {
      insertHospital.run(...h);
    }

    // 2. Seed Users (Exact 9 required demo accounts)
    const insertUser = db.prepare(`
      INSERT INTO users (
        id, email, password_hash, full_name, phone, designation, role,
        is_primary_admin, hospital_id, status, avatar_url, permissions_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const users = [
      [
        'USR-ADM-001',
        'admin@medtrust.demo',
        hashPassword('MedTrust@Admin2026'),
        'Dr. Kavitha Rao',
        '+91 98480 11200',
        'Chief Network Administrator',
        'admin',
        1,
        null,
        'Active',
        adminAvatar,
        JSON.stringify(ALL_PERMS),
        hoursAgo(1000),
      ],
      [
        'USR-REV-001',
        'reviewer1@medtrust.demo',
        hashPassword('MedTrust@Review2026'),
        'Dr. Arvind Menon',
        '+91 98480 22310',
        'Senior Clinical Compliance Reviewer',
        'reviewer',
        0,
        null,
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(950),
      ],
      [
        'USR-REV-002',
        'reviewer2@medtrust.demo',
        hashPassword('MedTrust@Verify2026'),
        'Meera Krishnan',
        '+91 98480 22320',
        'Hospital Accreditation Reviewer',
        'reviewer',
        0,
        null,
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(920),
      ],
      [
        'USR-HSP-001',
        'sunrise@medtrust.demo',
        hashPassword('Sunrise@Hospital2026'),
        'Dr. Rajeshwar Reddy',
        '+91 98481 44120',
        'Medical Director',
        'hospital',
        0,
        'HSP-001',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(720),
      ],
      [
        'USR-HSP-002',
        'citycare@medtrust.demo',
        hashPassword('CityCare@Hospital2026'),
        'Dr. Sunita Deshmukh',
        '+91 98481 21890',
        'Hospital Superintendent',
        'hospital',
        0,
        'HSP-002',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(900),
      ],
      [
        'USR-HSP-003',
        'greenlife@medtrust.demo',
        hashPassword('GreenLife@Hospital2026'),
        'Dr. Pradeep Varma',
        '+91 98481 60340',
        'Hospital Operations Director',
        'hospital',
        0,
        'HSP-003',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(640),
      ],
      [
        'USR-PHM-001',
        'pharmacist.sunrise@medtrust.demo',
        hashPassword('Pharma@Sunrise2026'),
        'Ananya Sharma',
        '+91 98482 44121',
        'Chief Hospital Pharmacist',
        'pharmacist',
        0,
        'HSP-001',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(710),
      ],
      [
        'USR-PHM-002',
        'pharmacist.citycare@medtrust.demo',
        hashPassword('Pharma@CityCare2026'),
        'Vikram Nair',
        '+91 98482 21891',
        'Lead Clinical Pharmacist',
        'pharmacist',
        0,
        'HSP-002',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(880),
      ],
      [
        'USR-PHM-003',
        'pharmacist.greenlife@medtrust.demo',
        hashPassword('Pharma@GreenLife2026'),
        'Srinivasulu Goud',
        '+91 98482 60341',
        'Senior Dispensing Pharmacist',
        'pharmacist',
        0,
        'HSP-003',
        'Active',
        null,
        JSON.stringify([]),
        hoursAgo(630),
      ],
    ];

    for (const u of users) {
      insertUser.run(...u);
    }

    // 3. Seed Hospital Documents (with multi-page PDF simulation + registration certificate scan)
    const insertDoc = db.prepare(`
      INSERT INTO hospital_documents (
        id, hospital_id, doc_type, file_name, mime_type, pages_json, uploaded_at, status, reviewer_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const makeCertPages = (hospName: string, regNo: string, hfrId: string, address: string, validity: string) =>
      JSON.stringify([
        {
          pageNumber: 1,
          title: 'Clinical Establishment Registration Certificate',
          imageUrl: certImage,
          lines: [
            `Facility Name: ${hospName}`,
            `Registration Number: ${regNo}`,
            `Health Facility Registry (HFR) ID: ${hfrId || 'Not Provided'}`,
            `Registered Address: ${address}, Hyderabad, Telangana`,
            `Certificate Validity: ${validity}`,
          ],
          stampText: 'SIMULATED DOCUMENT FOR MANUAL REVIEW',
        },
        {
          pageNumber: 2,
          title: 'Schedule of Authorized Clinical Departments & Bed Capacity',
          lines: [
            `Issuing Authority: State Clinical Establishments Board (Demo Record)`,
            `Facility: ${hospName}`,
            `Authorized Cold-Chain Pharmacy License: TS-DCA-PHM-${regNo.slice(-4)}`,
            `Emergency Essential Medicine Formulary: Approved`,
            `Note: Manual reviewer verification required; no automated external registry check is performed in this prototype.`,
          ],
          stampText: 'PAGE 2 OF 2 — SCHEDULE A',
        },
      ]);

    const docs = [
      ['DOC-001', 'HSP-001', 'Registration Certificate', 'Sunrise_Clinical_Reg_2019.pdf', 'application/pdf', makeCertPages('Sunrise Multi-Specialty Hospital', 'TS-HYD-CLIN-2019-4412', 'IN3610004412', 'Road No. 12, Banjara Hills', 'Valid through Dec 2028'), hoursAgo(715), 'Verified', 'Registration number matches uploaded certificate.'],
      ['DOC-002', 'HSP-001', 'Pharmacy License', 'Sunrise_Pharmacy_License_Form20.pdf', 'application/pdf', makeCertPages('Sunrise Multi-Specialty Hospital', 'TS-HYD-CLIN-2019-4412', 'IN3610004412', 'Road No. 12, Banjara Hills', 'Valid through Nov 2027'), hoursAgo(714), 'Verified', 'Cold-chain compliance verified manually.'],
      ['DOC-003', 'HSP-002', 'Registration Certificate', 'CityCare_Reg_Certificate.pdf', 'application/pdf', makeCertPages('CityCare General Hospital', 'TS-HYD-CLIN-2017-2189', 'IN3610002189', 'Plot 44, Jubilee Hills Checkpost Road', 'Valid through Aug 2028'), hoursAgo(890), 'Verified', 'All particulars confirmed during manual review.'],
      ['DOC-004', 'HSP-003', 'Registration Certificate', 'GreenLife_Clinical_Cert.pdf', 'application/pdf', makeCertPages('GreenLife Medical Center', 'TS-HYD-CLIN-2020-6034', 'IN3610006034', 'SP Road, Begumpet-Secunderabad Corridor', 'Valid through Oct 2028'), hoursAgo(635), 'Verified', 'Approved after confirming HFR documentation.'],
      ['DOC-005', 'HSP-004', 'Registration Certificate', 'DeccanHeart_Registration_2026.pdf', 'application/pdf', makeCertPages('Deccan Heart & Trauma Institute', 'TS-HYD-CLIN-2026-8821', 'IN3610008821', 'Greenlands Circle, Begumpet', 'Valid through Jan 2029'), hoursAgo(35), 'Submitted', null],
      ['DOC-006', 'HSP-004', 'Pharmacy License', 'DeccanHeart_Pharmacy_Form21C.jpg', 'image/jpeg', makeCertPages('Deccan Heart & Trauma Institute', 'TS-HYD-CLIN-2026-8821', 'IN3610008821', 'Greenlands Circle, Begumpet', 'Valid through Jan 2028'), hoursAgo(35), 'Submitted', null],
      ['DOC-007', 'HSP-005', 'Registration Certificate', 'CharminarCare_RegCert.pdf', 'application/pdf', makeCertPages('Charminar Care & Maternity Hospital', 'TS-HYD-CLIN-2026-8904', 'IN3610008904', 'Pillar 18, Mehdipatnam Main Road', 'Valid through Jun 2028'), hoursAgo(60), 'Submitted', 'Verify cold-chain pharmacy license addendum.'],
      ['DOC-008', 'HSP-005', 'Fire & Safety NOC', 'Pending_Upload_NOC.pdf', 'application/pdf', JSON.stringify([{ pageNumber: 1, title: 'Fire & Safety NOC — Incomplete Scan', lines: ['Document scan is truncated on bottom signature block.', 'Reviewer should request a clear re-upload before final approval.'], stampText: 'INCOMPLETE SCAN' }]), hoursAgo(59), 'Flagged', 'Signature stamp cut off at bottom edge.'],
      ['DOC-009', 'HSP-006', 'Registration Certificate', 'Gachibowli_Lifeline_Cert.pdf', 'application/pdf', makeCertPages('Gachibowli Lifeline Hospital', 'TS-HYD-CLIN-2026-8750', 'IN3610008750', 'Financial District Road, Gachibowli', 'Valid through Mar 2028'), hoursAgo(108), 'Verified', 'Primary clinical license verified.'],
      ['DOC-010', 'HSP-007', 'Registration Certificate', 'Kukatpally_CHC_ExpiredCert.pdf', 'application/pdf', makeCertPages('Kukatpally Community Health Center', 'TS-HYD-CLIN-2021-7120', '', 'KPHB Phase 3, Kukatpally', 'Expired Dec 2025'), hoursAgo(188), 'Flagged', 'Registration certificate expired prior to submission.'],
    ];
    for (const d of docs) {
      insertDoc.run(...d);
    }

    // 4. Seed Hospital Reviews
    const insertReview = db.prepare(`
      INSERT INTO hospital_reviews (
        id, hospital_id, reviewer_id, reviewer_name, action, comments, missing_docs_json, mismatches_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const reviews = [
      ['REV-001', 'HSP-001', 'USR-REV-001', 'Dr. Arvind Menon', 'Approved', 'Manual document review completed. Clinical registration certificate, HFR ID, and pharmacy license are consistent and legible.', '[]', '[]', hoursAgo(700)],
      ['REV-002', 'HSP-002', 'USR-REV-002', 'Meera Krishnan', 'Approved', 'All facility credentials and pharmacy Form 20/21 licenses confirmed via manual inspection.', '[]', '[]', hoursAgo(870)],
      ['REV-003', 'HSP-003', 'USR-REV-001', 'Dr. Arvind Menon', 'Approved', 'Registration particulars and contact details verified manually.', '[]', '[]', hoursAgo(620)],
      ['REV-004', 'HSP-005', 'USR-REV-002', 'Meera Krishnan', 'Marked Under Review', 'Started manual review. Registration certificate looks valid, checking Fire & Safety NOC scan clarity.', '["Updated Pharmacy Form 21C"]', '[]', hoursAgo(14)],
      ['REV-005', 'HSP-006', 'USR-REV-001', 'Dr. Arvind Menon', 'Requested Additional Documents', 'Please upload the renewed Drug Control Administration pharmacy license and cold-chain storage declaration.', '["Renewed Pharmacy License (Form 20/21)", "Cold-Chain Storage Certificate"]', '[]', hoursAgo(20)],
      ['REV-006', 'HSP-007', 'USR-REV-001', 'Dr. Arvind Menon', 'Rejected', 'Submitted Clinical Establishment Registration expired in December 2025. Reapply once renewed certificate is obtained.', '["Valid Clinical Establishment Certificate"]', '["Certificate validity expired"]', hoursAgo(48)],
    ];
    for (const r of reviews) {
      insertReview.run(...r);
    }

    // 5. Seed 12 Essential Medicines
    const insertMed = db.prepare(`
      INSERT INTO medicines (id, name, generic_name, category, dosage_form, strength, unit, is_essential)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const medicines = [
      ['MED-001', 'Epinephrine Injection', 'Adrenaline Bitartrate', 'Emergency & Critical Care', 'Ampoule', '1 mg/mL', 'Ampoules', 1],
      ['MED-002', 'Insulin Glargine', 'Insulin Glargine Recombinant', 'Endocrinology', 'Prefilled Pen', '100 IU/mL', 'Pens', 1],
      ['MED-003', 'Ceftriaxone IV', 'Ceftriaxone Sodium', 'Antibiotics', 'Vial', '1 g', 'Vials', 1],
      ['MED-004', 'Meropenem IV', 'Meropenem Trihydrate', 'Antibiotics', 'Vial', '1 g', 'Vials', 1],
      ['MED-005', 'Norepinephrine Concentrate', 'Noradrenaline Acid Tartrate', 'Emergency & Critical Care', 'Ampoule', '4 mg/4mL', 'Ampoules', 1],
      ['MED-006', 'Paracetamol IV Infusion', 'Acetaminophen IV', 'Analgesics & Antipyretics', 'IV Bottle', '1 g/100mL', 'Bottles', 1],
      ['MED-007', 'Enoxaparin Sodium', 'Low Molecular Weight Heparin', 'Cardiovascular', 'Prefilled Syringe', '40 mg/0.4mL', 'Syringes', 1],
      ['MED-008', 'Oxytocin Injection', 'Synthetic Oxytocin', 'Maternal & Pediatric', 'Ampoule', '10 IU/mL', 'Ampoules', 1],
      ['MED-009', 'Salbutamol Respules', 'Albuterol Sulfate', 'Respiratory', 'Nebulizer Solution', '2.5 mg/2.5mL', 'Respules', 1],
      ['MED-010', 'Normal Saline 0.9%', 'Sodium Chloride Intravenous', 'IV Fluids & Electrolytes', 'IV Bag', '500 mL', 'Bags', 1],
      ['MED-011', 'Vancomycin Hydrochloride', 'Vancomycin IV', 'Antibiotics', 'Vial', '500 mg', 'Vials', 1],
      ['MED-012', 'Atropine Sulfate Injection', 'Atropine Sulfate', 'Emergency & Critical Care', 'Ampoule', '0.6 mg/mL', 'Ampoules', 1],
    ];
    for (const m of medicines) {
      insertMed.run(...m);
    }

    // 6. Seed Rich Inventory across the 3 Verified Hospitals
    const insertInv = db.prepare(`
      INSERT INTO inventory (
        id, hospital_id, medicine_id, batch_number, manufacturer,
        available_quantity, minimum_required, avg_daily_consumption, lead_time_days,
        expiry_date, last_updated_at, last_updated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const inventoryRows = [
      // Sunrise Multi-Specialty Hospital (HSP-001)
      ['INV-101', 'HSP-001', 'MED-001', 'EPI-26A14', 'Cipla Critical Care', 18, 60, 12, 5, daysFromNow(240), hoursAgo(3), 'Ananya Sharma'], // Critical!
      ['INV-102', 'HSP-001', 'MED-002', 'INS-26B08', 'Biocon Biologics', 145, 70, 9, 4, daysFromNow(180), hoursAgo(12), 'Ananya Sharma'], // Surplus
      ['INV-103', 'HSP-001', 'MED-003', 'CEF-26C19', 'Sun Pharma', 210, 120, 22, 3, daysFromNow(150), hoursAgo(18), 'Ananya Sharma'], // Surplus
      ['INV-104', 'HSP-001', 'MED-004', 'MER-26D02', 'Dr. Reddy’s Labs', 38, 60, 11, 5, daysFromNow(210), hoursAgo(5), 'Ananya Sharma'], // Low stock!
      ['INV-105', 'HSP-001', 'MED-005', 'NOR-26E11', 'Neon Laboratories', 24, 55, 10, 4, daysFromNow(190), hoursAgo(9), 'Ananya Sharma'], // Critical!
      ['INV-106', 'HSP-001', 'MED-006', 'PCM-26F41', 'Baxter India', 420, 180, 35, 3, daysFromNow(290), hoursAgo(24), 'Ananya Sharma'], // Surplus
      ['INV-107', 'HSP-001', 'MED-007', 'ENX-26G07', 'Sanofi India', 190, 80, 14, 4, daysFromNow(36), hoursAgo(10), 'Ananya Sharma'], // Near-expiry Surplus!
      ['INV-108', 'HSP-001', 'MED-010', 'NSL-26H90', 'Otsuka Pharma', 640, 300, 75, 2, daysFromNow(340), hoursAgo(20), 'Ananya Sharma'], // Surplus
      ['INV-109', 'HSP-001', 'MED-011', 'VAN-26J15', 'Alkem Labs', 72, 60, 8, 5, daysFromNow(120), hoursAgo(30), 'Ananya Sharma'], // Adequate

      // CityCare General Hospital (HSP-002)
      ['INV-201', 'HSP-002', 'MED-001', 'EPI-26K22', 'Cipla Critical Care', 310, 90, 16, 4, daysFromNow(260), hoursAgo(4), 'Vikram Nair'], // Big Surplus (helps Sunrise!)
      ['INV-202', 'HSP-002', 'MED-002', 'INS-26L14', 'Novo Nordisk India', 42, 85, 14, 5, daysFromNow(170), hoursAgo(7), 'Vikram Nair'], // Low/Critical!
      ['INV-203', 'HSP-002', 'MED-003', 'CEF-26M03', 'Aurobindo Pharma', 280, 110, 20, 3, daysFromNow(26), hoursAgo(6), 'Vikram Nair'], // Near-expiry Surplus!
      ['INV-204', 'HSP-002', 'MED-004', 'MER-26N18', 'Dr. Reddy’s Labs', 240, 75, 12, 4, daysFromNow(220), hoursAgo(11), 'Vikram Nair'], // Surplus (helps Sunrise!)
      ['INV-205', 'HSP-002', 'MED-005', 'NOR-26P05', 'Neon Laboratories', 215, 70, 11, 4, daysFromNow(205), hoursAgo(16), 'Vikram Nair'], // Surplus
      ['INV-206', 'HSP-002', 'MED-007', 'ENX-26Q19', 'Sanofi India', 28, 70, 12, 5, daysFromNow(140), hoursAgo(2), 'Vikram Nair'], // Critical!
      ['INV-207', 'HSP-002', 'MED-008', 'OXY-26R11', 'Bharat Serums', 165, 65, 9, 3, daysFromNow(195), hoursAgo(19), 'Vikram Nair'], // Surplus
      ['INV-208', 'HSP-002', 'MED-009', 'SAL-26S04', 'Cipla Respiratory', 320, 120, 18, 3, daysFromNow(280), hoursAgo(22), 'Vikram Nair'], // Surplus
      ['INV-209', 'HSP-002', 'MED-011', 'VAN-26T31', 'Alkem Labs', 155, 60, 10, 4, daysFromNow(175), hoursAgo(14), 'Vikram Nair'], // Surplus

      // GreenLife Medical Center (HSP-003)
      ['INV-301', 'HSP-003', 'MED-001', 'EPI-26U09', 'Troikaa Pharma', 135, 50, 8, 4, daysFromNow(210), hoursAgo(15), 'Srinivasulu Goud'], // Surplus
      ['INV-302', 'HSP-003', 'MED-002', 'INS-26V17', 'Biocon Biologics', 210, 65, 10, 4, daysFromNow(160), hoursAgo(8), 'Srinivasulu Goud'], // Surplus (helps CityCare!)
      ['INV-303', 'HSP-003', 'MED-003', 'CEF-26W06', 'Sun Pharma', 34, 80, 15, 4, daysFromNow(130), hoursAgo(5), 'Srinivasulu Goud'], // Critical!
      ['INV-304', 'HSP-003', 'MED-006', 'PCM-26X20', 'Baxter India', 120, 100, 20, 3, daysFromNow(32), hoursAgo(12), 'Srinivasulu Goud'], // Near expiry
      ['INV-305', 'HSP-003', 'MED-008', 'OXY-26Y12', 'Bharat Serums', 22, 60, 11, 5, daysFromNow(185), hoursAgo(4), 'Srinivasulu Goud'], // Critical!
      ['INV-306', 'HSP-003', 'MED-009', 'SAL-26Z08', 'Cipla Respiratory', 95, 70, 11, 3, daysFromNow(240), hoursAgo(26), 'Srinivasulu Goud'], // Adequate
      ['INV-307', 'HSP-003', 'MED-010', 'NSL-26A77', 'Otsuka Pharma', 510, 200, 45, 2, daysFromNow(310), hoursAgo(28), 'Srinivasulu Goud'], // Surplus
      ['INV-308', 'HSP-003', 'MED-012', 'ATR-25Z01', 'Neon Laboratories', 14, 30, 4, 4, daysFromNow(-6), hoursAgo(40), 'Srinivasulu Goud'], // Expired batch (for expiry guard!)
    ];
    for (const inv of inventoryRows) {
      insertInv.run(...inv);
    }

    // 7. Seed Stock Transactions
    const insertTxn = db.prepare(`
      INSERT INTO stock_transactions (
        id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
        batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
        expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
        related_request_id, related_transfer_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const txns = [
      ['TXN-9001', 'HSP-001', 'INV-101', 'MED-001', 'Epinephrine Injection', 'Emergency & Critical Care', 'EPI-26A14', 'Cipla Critical Care', 42, 18, -24, daysFromNow(240), 'Stock Reduced', 'Emergency trauma ward overnight surge consumption', null, 'USR-PHM-001', 'Ananya Sharma', null, null, hoursAgo(3)],
      ['TXN-9002', 'HSP-002', 'INV-201', 'MED-001', 'Epinephrine Injection', 'Emergency & Critical Care', 'EPI-26K22', 'Cipla Critical Care', 210, 310, 100, daysFromNow(260), 'Stock Added', 'Quarterly distributor replenishment received', 'GRN-CC-2026-412.pdf', 'USR-PHM-002', 'Vikram Nair', null, null, hoursAgo(18)],
      ['TXN-9003', 'HSP-003', 'INV-303', 'MED-003', 'Ceftriaxone IV', 'Antibiotics', 'CEF-26W06', 'Sun Pharma', 64, 34, -30, daysFromNow(130), 'Stock Reduced', 'Surgical prophylaxis & inpatient ward dispensing', null, 'USR-PHM-003', 'Srinivasulu Goud', null, null, hoursAgo(5)],
      ['TXN-9004', 'HSP-001', 'INV-106', 'MED-006', 'Paracetamol IV Infusion', 'Analgesics & Antipyretics', 'PCM-26F41', 'Baxter India', 470, 420, -50, daysFromNow(290), 'Medicine Dispatched', 'Inter-hospital transfer to GreenLife Medical Center', null, 'USR-PHM-001', 'Ananya Sharma', 'REQ-5003', 'TRF-7003', hoursAgo(26)],
      ['TXN-9005', 'HSP-003', 'INV-304', 'MED-006', 'Paracetamol IV Infusion', 'Analgesics & Antipyretics', 'PCM-26F41', 'Baxter India', 70, 120, 50, daysFromNow(290), 'Medicine Received', 'Received inter-hospital transfer from Sunrise Multi-Specialty', null, 'USR-PHM-003', 'Srinivasulu Goud', 'REQ-5003', 'TRF-7003', hoursAgo(24)],
      ['TXN-9006', 'HSP-002', 'INV-206', 'MED-007', 'Enoxaparin Sodium', 'Cardiovascular', 'ENX-26Q19', 'Sanofi India', 36, 28, -8, daysFromNow(140), 'Inventory Correction', 'Cycle count reconciliation in Cardiac ICU cabinet', null, 'USR-PHM-002', 'Vikram Nair', null, null, hoursAgo(2)],
      ['TXN-9007', 'HSP-003', 'INV-308', 'MED-012', 'Atropine Sulfate Injection', 'Emergency & Critical Care', 'ATR-25Z01', 'Neon Laboratories', 14, 14, 0, daysFromNow(-6), 'Medicine Expired', 'Quarantined expired batch pending safe pharmaceutical disposal', null, 'USR-PHM-003', 'Srinivasulu Goud', null, null, hoursAgo(40)],
    ];
    for (const t of txns) {
      insertTxn.run(...t);
    }

    // 8. Seed Medicine Requests (Pending, Accepted, Partially Accepted, Rejected)
    const insertReq = db.prepare(`
      INSERT INTO medicine_requests (
        id, requester_hospital_id, supplier_hospital_id, medicine_id, inventory_id,
        requested_quantity, approved_quantity, suggested_quantity, urgency, reason,
        status, supplier_note, created_by_id, created_by_name, action_history_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const reqs = [
      [
        'REQ-5001',
        'HSP-001',
        'HSP-002',
        'MED-001',
        'INV-201',
        80,
        80,
        null,
        'Critical',
        'ICU trauma caseload spike depleted Banjara Hills emergency stock below safety threshold.',
        'Accepted',
        'Approved full 80 ampoules from surplus batch EPI-26K22. Pharmacist preparing cold-pack dispatch.',
        'USR-HSP-001',
        'Dr. Rajeshwar Reddy',
        JSON.stringify([
          { timestamp: hoursAgo(6), actorName: 'Dr. Rajeshwar Reddy', actorRole: 'hospital', action: 'Submitted Request', note: 'Requested 80 Ampoules (Critical)' },
          { timestamp: hoursAgo(5), actorName: 'Dr. Sunita Deshmukh', actorRole: 'hospital', action: 'Accepted', note: 'Approved 80 Ampoules for immediate transfer.' },
        ]),
        hoursAgo(6),
        hoursAgo(5),
      ],
      [
        'REQ-5002',
        'HSP-003',
        'HSP-002',
        'MED-003',
        'INV-203',
        90,
        90,
        null,
        'High',
        'Surgical ward antibiotic demand; can utilize CityCare near-expiry surplus within 2 weeks.',
        'Accepted',
        'Accepted 90 vials from batch CEF-26M03. Ready for dispatch.',
        'USR-HSP-003',
        'Dr. Pradeep Varma',
        JSON.stringify([
          { timestamp: hoursAgo(10), actorName: 'Dr. Pradeep Varma', actorRole: 'hospital', action: 'Submitted Request', note: 'Requested 90 Vials (High)' },
          { timestamp: hoursAgo(8), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Accepted', note: 'Batch verified non-expired; assigned for dispatch.' },
        ]),
        hoursAgo(10),
        hoursAgo(8),
      ],
      [
        'REQ-5003',
        'HSP-003',
        'HSP-001',
        'MED-006',
        'INV-106',
        50,
        50,
        null,
        'Routine',
        'Post-operative ward replenishment ahead of scheduled distributor shipment.',
        'Accepted',
        'Delivered and verified.',
        'USR-HSP-003',
        'Dr. Pradeep Varma',
        JSON.stringify([
          { timestamp: hoursAgo(30), actorName: 'Dr. Pradeep Varma', actorRole: 'hospital', action: 'Submitted Request', note: 'Requested 50 Bottles' },
          { timestamp: hoursAgo(28), actorName: 'Ananya Sharma', actorRole: 'pharmacist', action: 'Accepted', note: 'Approved 50 Bottles.' },
        ]),
        hoursAgo(30),
        hoursAgo(24),
      ],
      [
        'REQ-5004',
        'HSP-002',
        'HSP-001',
        'MED-007',
        'INV-107',
        60,
        null,
        null,
        'Critical',
        'Cardiac ICU anticoagulation stock dropped below 3-day cover; requesting Sunrise surplus.',
        'Pending',
        null,
        'USR-HSP-002',
        'Dr. Sunita Deshmukh',
        JSON.stringify([
          { timestamp: hoursAgo(2), actorName: 'Dr. Sunita Deshmukh', actorRole: 'hospital', action: 'Submitted Request', note: 'Requested 60 Syringes (Critical)' },
        ]),
        hoursAgo(2),
        hoursAgo(2),
      ],
      [
        'REQ-5005',
        'HSP-002',
        'HSP-003',
        'MED-002',
        'INV-302',
        70,
        null,
        null,
        'High',
        'Endocrinology outpatient & inpatient insulin buffer running low.',
        'Pending',
        null,
        'USR-PHM-002',
        'Vikram Nair',
        JSON.stringify([
          { timestamp: hoursAgo(1.5), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Submitted Request', note: 'Requested 70 Pens (High)' },
        ]),
        hoursAgo(1.5),
        hoursAgo(1.5),
      ],
      [
        'REQ-5006',
        'HSP-001',
        'HSP-003',
        'MED-008',
        'INV-305',
        40,
        null,
        null,
        'Routine',
        'Maternity reserve replenishment request.',
        'Rejected',
        'Unable to fulfill: GreenLife Oxytocin stock is currently critical (22 ampoules). Recommend requesting from CityCare General.',
        'USR-HSP-001',
        'Dr. Rajeshwar Reddy',
        JSON.stringify([
          { timestamp: hoursAgo(18), actorName: 'Dr. Rajeshwar Reddy', actorRole: 'hospital', action: 'Submitted Request', note: 'Requested 40 Ampoules' },
          { timestamp: hoursAgo(16), actorName: 'Dr. Pradeep Varma', actorRole: 'hospital', action: 'Rejected', note: 'Insufficient local safety stock.' },
        ]),
        hoursAgo(18),
        hoursAgo(16),
      ],
    ];
    for (const r of reqs) {
      insertReq.run(...r);
    }

    // 9. Seed Transfers (Dispatched/In Transit, Preparing, Delivered, Pending)
    const insertTransfer = db.prepare(`
      INSERT INTO transfers (
        id, request_id, sender_hospital_id, receiver_hospital_id, medicine_id,
        source_inventory_id, batch_number, manufacturer, expiry_date, quantity,
        status, responsible_pharmacist_id, responsible_pharmacist_name, notes,
        inventory_settled, timeline_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const transfers = [
      [
        'TRF-7001',
        'REQ-5001',
        'HSP-002',
        'HSP-001',
        'MED-001',
        'INV-201',
        'EPI-26K22',
        'Cipla Critical Care',
        daysFromNow(260),
        80,
        'In Transit',
        'USR-PHM-002',
        'Vikram Nair',
        'Temperature-monitored courier van en route from Jubilee Hills to Banjara Hills (simulated prototype route).',
        0,
        JSON.stringify([
          { timestamp: hoursAgo(5), actorName: 'Dr. Sunita Deshmukh', actorRole: 'hospital', action: 'Transfer Created', note: 'From REQ-5001' },
          { timestamp: hoursAgo(4), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Preparing', note: 'Sealed batch EPI-26K22 in insulated box.' },
          { timestamp: hoursAgo(2.5), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Dispatched', note: 'Handed over to medical courier.' },
          { timestamp: hoursAgo(1), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'In Transit', note: 'Expected arrival at Sunrise Pharmacy Bay.' },
        ]),
        hoursAgo(5),
        hoursAgo(1),
      ],
      [
        'TRF-7002',
        'REQ-5002',
        'HSP-002',
        'HSP-003',
        'MED-003',
        'INV-203',
        'CEF-26M03',
        'Aurobindo Pharma',
        daysFromNow(26),
        90,
        'Preparing',
        'USR-PHM-002',
        'Vikram Nair',
        'Prioritizing near-expiry batch to prevent wastage; labeling secondary carton.',
        0,
        JSON.stringify([
          { timestamp: hoursAgo(8), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Transfer Created', note: 'From REQ-5002' },
          { timestamp: hoursAgo(3), actorName: 'Vikram Nair', actorRole: 'pharmacist', action: 'Preparing', note: 'Quality check & batch verification complete.' },
        ]),
        hoursAgo(8),
        hoursAgo(3),
      ],
      [
        'TRF-7003',
        'REQ-5003',
        'HSP-001',
        'HSP-003',
        'MED-006',
        'INV-106',
        'PCM-26F41',
        'Baxter India',
        daysFromNow(290),
        50,
        'Delivered',
        'USR-PHM-001',
        'Ananya Sharma',
        'Delivered in intact cartons; inventory adjusted at both hospitals.',
        1,
        JSON.stringify([
          { timestamp: hoursAgo(28), actorName: 'Ananya Sharma', actorRole: 'pharmacist', action: 'Transfer Created', note: 'From REQ-5003' },
          { timestamp: hoursAgo(26), actorName: 'Ananya Sharma', actorRole: 'pharmacist', action: 'Dispatched', note: 'Dispatched via hospital transport.' },
          { timestamp: hoursAgo(24), actorName: 'Srinivasulu Goud', actorRole: 'pharmacist', action: 'Delivered', note: 'Confirmed receipt of 50 bottles.' },
        ]),
        hoursAgo(28),
        hoursAgo(24),
      ],
    ];
    for (const tr of transfers) {
      insertTransfer.run(...tr);
    }

    // 10. Seed Notifications
    const insertNotif = db.prepare(`
      INSERT INTO notifications (
        id, user_id, target_role, target_hospital_id, title, description,
        category, related_hospital_name, related_id, link_route, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const notifs = [
      ['NTF-1001', null, null, 'HSP-001', 'Incoming Medicine Request (REQ-5004)', 'CityCare General Hospital requested 60 syringes of Enoxaparin Sodium (Critical urgency).', 'Request', 'CityCare General Hospital', 'REQ-5004', '/incoming-requests', 0, hoursAgo(2)],
      ['NTF-1002', null, null, 'HSP-001', 'Transfer TRF-7001 In Transit', '80 ampoules of Epinephrine Injection from CityCare General Hospital are currently in transit.', 'Transfer', 'CityCare General Hospital', 'TRF-7001', '/transfers', 0, hoursAgo(1)],
      ['NTF-1003', null, null, 'HSP-001', 'Critical Stock Alert: Epinephrine Injection', 'Available stock dropped to 18 ampoules (minimum required: 60). Estimated 1.5 days cover.', 'Stock', 'Sunrise Multi-Specialty Hospital', 'INV-101', '/stock-updates', 0, hoursAgo(3)],
      ['NTF-1004', null, null, 'HSP-002', 'Near-Expiry Advisory: Ceftriaxone IV', 'Batch CEF-26M03 (280 vials) expires in 26 days. Consider redistributing surplus.', 'Stock', 'CityCare General Hospital', 'INV-203', '/stock-updates', 0, hoursAgo(6)],
      ['NTF-1005', null, null, 'HSP-003', 'Incoming Medicine Request (REQ-5005)', 'CityCare General Hospital requested 70 pens of Insulin Glargine (High urgency).', 'Request', 'CityCare General Hospital', 'REQ-5005', '/incoming-requests', 0, hoursAgo(1.5)],
      ['NTF-1006', null, 'reviewer', null, 'New Hospital Application Pending Review', 'Deccan Heart & Trauma Institute submitted registration documents for manual verification.', 'Verification', 'Deccan Heart & Trauma Institute', 'HSP-004', '/applications', 0, hoursAgo(35)],
      ['NTF-1007', null, 'admin', null, 'Critical Stockout Alert Across Network', '4 essential medicine batches across Hyderabad network hospitals are currently in Critical status.', 'Stock', 'Network-wide', null, '/inventory', 0, hoursAgo(2)],
      ['NTF-1008', null, 'admin', null, 'New Hospital Registration Submitted', 'Deccan Heart & Trauma Institute registered and is awaiting compliance review.', 'Verification', 'Deccan Heart & Trauma Institute', 'HSP-004', '/hospitals', 0, hoursAgo(35)],
    ];
    for (const n of notifs) {
      insertNotif.run(...n);
    }

    // 11. Seed Activity Logs
    const insertLog = db.prepare(`
      INSERT INTO activity_logs (
        id, actor_id, actor_name, actor_role, hospital_id, action, entity_type, entity_id, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const logs = [
      ['ACT-3001', 'USR-HSP-002', 'Dr. Sunita Deshmukh', 'hospital', 'HSP-002', 'Created Medicine Request', 'Request', 'REQ-5004', 'Requested 60 Syringes of Enoxaparin Sodium from Sunrise Multi-Specialty Hospital.', hoursAgo(2)],
      ['ACT-3002', 'USR-PHM-002', 'Vikram Nair', 'pharmacist', 'HSP-002', 'Updated Transfer Status', 'Transfer', 'TRF-7001', 'Marked transfer TRF-7001 (80 Epinephrine Ampoules to Sunrise) as In Transit.', hoursAgo(1)],
      ['ACT-3003', 'USR-PHM-001', 'Ananya Sharma', 'pharmacist', 'HSP-001', 'Recorded Stock Reduction', 'Inventory', 'INV-101', 'Reduced Epinephrine Injection batch EPI-26A14 from 42 to 18 ampoules.', hoursAgo(3)],
      ['ACT-3004', 'USR-REV-002', 'Meera Krishnan', 'reviewer', 'HSP-005', 'Marked Application Under Review', 'Hospital', 'HSP-005', 'Flagged incomplete Fire & Safety NOC scan for Charminar Care & Maternity Hospital.', hoursAgo(14)],
      ['ACT-3005', 'USR-REV-001', 'Dr. Arvind Menon', 'reviewer', 'HSP-006', 'Requested Additional Documents', 'Hospital', 'HSP-006', 'Requested renewed pharmacy license and cold-chain certificate from Gachibowli Lifeline Hospital.', hoursAgo(20)],
      ['ACT-3006', 'USR-PHM-003', 'Srinivasulu Goud', 'pharmacist', 'HSP-003', 'Confirmed Transfer Delivery', 'Transfer', 'TRF-7003', 'Confirmed receipt of 50 Paracetamol IV Infusion bottles from Sunrise Multi-Specialty Hospital.', hoursAgo(24)],
    ];
    for (const l of logs) {
      insertLog.run(...l);
    }

    // 12. Seed Announcements
    db.prepare(`
      INSERT INTO announcements (id, title, message, severity, created_by_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'ANN-001',
      'Monsoon Critical-Care Reserve Advisory',
      'Verified Hyderabad network hospitals are advised to review Epinephrine, Norepinephrine, and IV antibiotic reserves and share surplus expiring within 45 days.',
      'Advisory',
      'Dr. Kavitha Rao',
      hoursAgo(12)
    );
  });

  seed();
  applyProductionCredentialOverrides();
}
