import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import {
  db,
  generateId,
  hashPassword,
  verifyPassword,
  haversineKm,
} from './db.ts';
import type { AdminPermission, UserRole } from '../src/types.ts';
import { invalidateAiCache } from './ai-engine.ts';
import { captureDailyInventorySnapshots, recordConsumptionEntry } from './ai-db.ts';

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  designation: string;
  role: UserRole;
  is_primary_admin: boolean;
  hospital_id: string | null;
  hospital_name: string | null;
  status: string;
  avatar_url: string | null;
  permissions: AdminPermission[];
  notification_prefs: Record<string, boolean>;
  created_at: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  token?: string;
}

// --- Real-Time SSE Clients ---
const sseClients = new Set<Response>();

export function broadcastEvent(eventType: string, payload: Record<string, unknown>): void {
  const data = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
  for (const res of sseClients) {
    try {
      res.write(`event: medtrust\ndata: ${data}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

function closeAllSseSessions(): void {
  const data = JSON.stringify({
    type: 'session_revoked',
    message: 'All active sessions were revoked by an administrator. Please sign in again.',
    timestamp: new Date().toISOString(),
  });
  for (const res of Array.from(sseClients)) {
    try {
      res.write(`event: session_revoked\ndata: ${data}\n\n`);
      res.end();
    } catch {
      // ignore already closed stream
    }
    sseClients.delete(res);
  }
}

// --- Helpers ---
function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function formatUserRow(row: any): AuthUser {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    phone: row.phone || '',
    designation: row.designation || '',
    role: row.role as UserRole,
    is_primary_admin: Boolean(row.is_primary_admin),
    hospital_id: row.hospital_id || null,
    hospital_name: row.hospital_name || null,
    status: row.status,
    avatar_url: row.avatar_url || null,
    permissions: safeJsonParse<AdminPermission[]>(row.permissions_json, []),
    notification_prefs: safeJsonParse<Record<string, boolean>>(row.notification_prefs_json, {
      requests: true,
      transfers: true,
      lowStock: true,
      expiry: true,
      verifications: true,
    }),
    created_at: row.created_at,
  };
}

export function hasAdminPermission(user: AuthUser, perm: AdminPermission): boolean {
  if (user.role !== 'admin') return false;
  if (user.is_primary_admin) return true;
  return user.permissions.includes(perm);
}

function getUserByToken(token: string): AuthUser | null {
  const now = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.*, h.name as hospital_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN hospitals h ON h.id = u.hospital_id
       WHERE s.token = ? AND s.expires_at > ? AND u.status = 'Active'`
    )
    .get(token, now) as any;
  return row ? formatUserRow(row) : null;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  let token = '';
  if (header && header.startsWith('Bearer ')) {
    token = header.slice(7).trim();
  }
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const user = getUserByToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  req.user = user;
  req.token = token;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

function requireAdminPerm(perm: AdminPermission) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'admin' && !hasAdminPermission(req.user, perm)) {
      res.status(403).json({ error: `Missing required permission: ${perm}` });
      return;
    }
    next();
  };
}

export function logActivity(
  actor: { id: string; full_name: string; role: string; hospital_id?: string | null },
  action: string,
  entityType: string,
  entityId: string | null,
  details: string
): void {
  db.prepare(
    `INSERT INTO activity_logs (id, actor_id, actor_name, actor_role, hospital_id, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    generateId('ACT'),
    actor.id,
    actor.full_name,
    actor.role,
    actor.hospital_id || null,
    action,
    entityType,
    entityId,
    details,
    new Date().toISOString()
  );
}

function createNotification(params: {
  userId?: string | null;
  targetRole?: string | null;
  targetHospitalId?: string | null;
  title: string;
  description: string;
  category: string;
  relatedHospitalName?: string | null;
  relatedId?: string | null;
  linkRoute?: string | null;
}): void {
  db.prepare(
    `INSERT INTO notifications (
      id, user_id, target_role, target_hospital_id, title, description,
      category, related_hospital_name, related_id, link_route, is_read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    generateId('NTF'),
    params.userId || null,
    params.targetRole || null,
    params.targetHospitalId || null,
    params.title,
    params.description,
    params.category,
    params.relatedHospitalName || null,
    params.relatedId || null,
    params.linkRoute || null,
    new Date().toISOString()
  );
}

function enrichInventoryRow(row: any, refLat?: number | null, refLng?: number | null) {
  const todayMs = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const expMs = new Date(row.expiry_date).getTime();
  const daysToExpiry = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
  const isExpired = daysToExpiry <= 0;
  const isNearExpiry = !isExpired && daysToExpiry <= 45;
  const qty = Number(row.available_quantity);
  const minReq = Number(row.minimum_required);
  const daily = Math.max(Number(row.avg_daily_consumption) || 1, 0.5);
  const leadTime = Number(row.lead_time_days) || 4;

  let stockStatus: 'Surplus' | 'Adequate' | 'Low Stock' | 'Critical' | 'Expired' = 'Adequate';
  if (isExpired) {
    stockStatus = 'Expired';
  } else if (qty <= Math.ceil(minReq * 0.5)) {
    stockStatus = 'Critical';
  } else if (qty < minReq) {
    stockStatus = 'Low Stock';
  } else if (qty >= Math.ceil(minReq * 1.4)) {
    stockStatus = 'Surplus';
  }

  const surplusQty = isExpired ? 0 : Math.max(0, qty - minReq);
  const daysUntilStockout = isExpired ? 0 : Math.round((qty / daily) * 10) / 10;

  let riskLevel: 'Low Risk' | 'Medium Risk' | 'High Risk' | 'Critical Risk' = 'Low Risk';
  if (isExpired || daysUntilStockout <= Math.max(2, leadTime * 0.6)) {
    riskLevel = 'Critical Risk';
  } else if (daysUntilStockout <= leadTime + 2 || stockStatus === 'Low Stock') {
    riskLevel = 'High Risk';
  } else if (daysUntilStockout <= leadTime + 6) {
    riskLevel = 'Medium Risk';
  }

  const distanceKm =
    refLat != null && refLng != null && row.hospital_lat != null && row.hospital_lng != null
      ? haversineKm(refLat, refLng, row.hospital_lat, row.hospital_lng)
      : undefined;

  return {
    id: row.id,
    hospital_id: row.hospital_id,
    hospital_name: row.hospital_name,
    hospital_city: row.hospital_city,
    hospital_verification_status: row.hospital_verification_status,
    hospital_phone: row.hospital_phone,
    hospital_contact: row.hospital_contact,
    hospital_lat: row.hospital_lat,
    hospital_lng: row.hospital_lng,
    medicine_id: row.medicine_id,
    medicine_name: row.medicine_name,
    generic_name: row.generic_name,
    category: row.category,
    dosage_form: row.dosage_form,
    strength: row.strength,
    unit: row.unit,
    batch_number: row.batch_number,
    manufacturer: row.manufacturer,
    available_quantity: qty,
    minimum_required: minReq,
    avg_daily_consumption: daily,
    lead_time_days: leadTime,
    expiry_date: row.expiry_date,
    last_updated_at: row.last_updated_at,
    last_updated_by: row.last_updated_by,
    stock_status: stockStatus,
    surplus_quantity: surplusQty,
    days_to_expiry: daysToExpiry,
    is_near_expiry: isNearExpiry,
    is_expired: isExpired,
    days_until_stockout: daysUntilStockout,
    risk_level: riskLevel,
    distance_km: distanceKm,
  };
}

function getAllEnrichedInventory(refHospitalId?: string | null) {
  let refLat: number | null = null;
  let refLng: number | null = null;
  if (refHospitalId) {
    const h = db.prepare('SELECT latitude, longitude FROM hospitals WHERE id = ?').get(refHospitalId) as any;
    if (h) {
      refLat = h.latitude;
      refLng = h.longitude;
    }
  }
  const rows = db
    .prepare(
      `SELECT i.*, m.name as medicine_name, m.generic_name, m.category, m.dosage_form, m.strength, m.unit,
              h.name as hospital_name, h.city as hospital_city, h.verification_status as hospital_verification_status,
              h.phone as hospital_phone, h.contact_person as hospital_contact,
              h.latitude as hospital_lat, h.longitude as hospital_lng
       FROM inventory i
       JOIN medicines m ON m.id = i.medicine_id
       JOIN hospitals h ON h.id = i.hospital_id
       ORDER BY i.last_updated_at DESC`
    )
    .all() as any[];
  return rows.map((r) => enrichInventoryRow(r, refLat, refLng));
}

function computeRecommendations(hospitalFilterId?: string | null) {
  const allInv = getAllEnrichedInventory(hospitalFilterId);
  const verifiedInv = allInv.filter((i) => i.hospital_verification_status === 'Verified' && !i.is_expired);

  const shortages = verifiedInv.filter(
    (i) =>
      (i.risk_level === 'Critical Risk' || i.risk_level === 'High Risk' || i.stock_status === 'Critical' || i.stock_status === 'Low Stock') &&
      (!hospitalFilterId || i.hospital_id === hospitalFilterId)
  );

  const recommendations: any[] = [];
  for (const sh of shortages) {
    const suppliers = verifiedInv
      .filter(
        (sup) =>
          sup.medicine_id === sh.medicine_id &&
          sup.hospital_id !== sh.hospital_id &&
          sup.surplus_quantity >= 10 &&
          sup.days_to_expiry > 14
      )
      .map((sup) => {
        const dist =
          sh.hospital_lat != null && sh.hospital_lng != null && sup.hospital_lat != null && sup.hospital_lng != null
            ? haversineKm(sh.hospital_lat, sh.hospital_lng, sup.hospital_lat, sup.hospital_lng)
            : 5;
        // Prioritize near-expiry surplus to prevent wastage, then shorter distance, then larger surplus
        const score = (sup.is_near_expiry ? 50 : 0) + Math.max(0, 30 - dist * 2) + Math.min(sup.surplus_quantity / 5, 40);
        return { sup, dist, score };
      })
      .sort((a, b) => b.score - a.score);

    if (suppliers.length > 0) {
      const best = suppliers[0];
      const deficit = Math.max(sh.minimum_required - sh.available_quantity + Math.ceil(sh.avg_daily_consumption * 3), 20);
      const recommendedQty = Math.min(best.sup.surplus_quantity, deficit);
      const reasons: string[] = [];
      if (sh.days_until_stockout <= 4) {
        reasons.push(`Est. ${sh.days_until_stockout} days until stockout`);
      } else {
        reasons.push(`Below minimum reserve (${sh.available_quantity}/${sh.minimum_required})`);
      }
      if (best.sup.is_near_expiry) {
        reasons.push(`Supplier batch expires in ${best.sup.days_to_expiry} days — prevents wastage`);
      }
      reasons.push(`${best.dist} km away with ${best.sup.surplus_quantity} surplus ${sh.unit.toLowerCase()}`);

      recommendations.push({
        medicine_id: sh.medicine_id,
        medicine_name: sh.medicine_name,
        category: sh.category,
        unit: sh.unit,
        shortage_hospital_id: sh.hospital_id,
        shortage_hospital_name: sh.hospital_name,
        shortage_current_qty: sh.available_quantity,
        shortage_min_qty: sh.minimum_required,
        days_until_stockout: sh.days_until_stockout,
        risk_level: sh.risk_level,
        supplier_hospital_id: best.sup.hospital_id,
        supplier_hospital_name: best.sup.hospital_name,
        supplier_inventory_id: best.sup.id,
        supplier_batch: best.sup.batch_number,
        supplier_available_qty: best.sup.available_quantity,
        supplier_surplus_qty: best.sup.surplus_quantity,
        supplier_expiry_date: best.sup.expiry_date,
        supplier_days_to_expiry: best.sup.days_to_expiry,
        recommended_transfer_qty: recommendedQty,
        distance_km: best.dist,
        rationale: reasons.join(' · '),
      });
    }
  }
  return recommendations.sort((a, b) => a.days_until_stockout - b.days_until_stockout);
}

function checkStockAlerts(hospitalId: string, hospitalName: string, invRow: any) {
  const enriched = enrichInventoryRow({
    ...invRow,
    hospital_name: hospitalName,
    hospital_city: 'Hyderabad',
    hospital_verification_status: 'Verified',
  });
  if (enriched.stock_status === 'Critical') {
    createNotification({
      targetHospitalId: hospitalId,
      title: `Critical Stock Alert: ${enriched.medicine_name}`,
      description: `Available stock is ${enriched.available_quantity} ${enriched.unit} (minimum required: ${enriched.minimum_required}). Estimated ${enriched.days_until_stockout} days cover.`,
      category: 'Stock',
      relatedHospitalName: hospitalName,
      relatedId: enriched.id,
      linkRoute: '/stock-updates',
    });
  } else if (enriched.is_near_expiry) {
    createNotification({
      targetHospitalId: hospitalId,
      title: `Near-Expiry Alert: ${enriched.medicine_name}`,
      description: `Batch ${enriched.batch_number} expires in ${enriched.days_to_expiry} days (${enriched.expiry_date}). Consider sharing surplus.`,
      category: 'Stock',
      relatedHospitalName: hospitalName,
      relatedId: enriched.id,
      linkRoute: '/stock-updates',
    });
  }
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // --- SSE Real-Time Synchronization ---
  router.get('/events', (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    if (!token || !getUserByToken(token)) {
      res.status(401).json({ error: 'Unauthorized stream' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: {"status":"ok"}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // --- Authentication ---
  router.post('/auth/login', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      res.status(400).json({ error: 'Please enter both email address and password.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT u.*, h.name as hospital_name, h.account_status as hospital_account_status
         FROM users u
         LEFT JOIN hospitals h ON h.id = u.hospital_id
         WHERE LOWER(u.email) = ?`
      )
      .get(email) as any;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    if (row.status !== 'Active') {
      res.status(403).json({ error: `Account is currently ${row.status.toLowerCase()}. Contact your network administrator.` });
      return;
    }

    if (row.hospital_id && row.hospital_account_status && row.hospital_account_status !== 'Active') {
      res.status(403).json({ error: `Associated hospital account is ${row.hospital_account_status.toLowerCase()}.` });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
      token,
      row.id,
      now.toISOString(),
      expires.toISOString()
    );

    const user = formatUserRow(row);
    logActivity(user, 'Signed In', 'Session', user.id, `${user.full_name} (${user.role}) signed into MedTrust.`);

    res.json({ token, user });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
    }
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // Public Hospital Registration Application (feeds directly into Reviewer Dashboard!)
  router.post('/auth/register-hospital', (req: Request, res: Response) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const registration_number = String(body.registration_number || '').trim();
    const hfr_id = String(body.hfr_id || '').trim() || null;
    const contact_person = String(body.contact_person || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const phone = String(body.phone || '').trim();
    const address = String(body.address || '').trim();
    const city = String(body.city || 'Hyderabad').trim();
    const state = String(body.state || 'Telangana').trim();
    const postal_code = String(body.postal_code || '500001').trim();
    const beds = Math.max(10, Number(body.beds) || 80);
    const certFileName = sanitizeDocumentFileName(body.cert_file_name);

    if (!name || !registration_number || !contact_person || !email || password.length < 8 || !phone || !address) {
      res.status(400).json({ error: 'All required hospital fields and a password (min 8 characters) must be provided.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (!certFileName) {
      res.status(400).json({ error: 'Invalid certificate filename. Only PDF, PNG, JPG, JPEG, or WEBP filenames are permitted.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (exists) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const hospitalId = generateId('HSP');
    const userId = generateId('USR-HSP');
    const now = new Date().toISOString();
    // Place newly registered demo hospitals inside Hyderabad metropolitan area
    const lat = 17.395 + (Math.random() * 0.085);
    const lng = 78.375 + (Math.random() * 0.115);

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO hospitals (
          id, name, logo_url, registration_number, hfr_id, contact_person, email, phone,
          address, city, state, postal_code, latitude, longitude, beds, facilities_json,
          verification_status, account_status, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', 'Active', ?, ?)`
      ).run(
        hospitalId,
        name,
        registration_number,
        hfr_id,
        contact_person,
        email,
        phone,
        address,
        city,
        state,
        postal_code,
        Number(lat.toFixed(4)),
        Number(lng.toFixed(4)),
        beds,
        JSON.stringify(['Emergency Department', 'Central Pharmacy', 'Inpatient Wards']),
        now,
        now
      );

      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, full_name, phone, designation, role,
          is_primary_admin, hospital_id, status, avatar_url, permissions_json, created_at
        ) VALUES (?, ?, ?, ?, ?, 'Hospital Representative', 'hospital', 0, ?, 'Active', NULL, '[]', ?)`
      ).run(userId, email, hashPassword(password), contact_person, phone, hospitalId, now);

      const pages = [
        {
          pageNumber: 1,
          title: 'Uploaded Clinical Registration Certificate',
          imageUrl: '/src/assets/images/hospital_cert_sample_1796876815132.jpg',
          lines: [
            `Facility Name: ${name}`,
            `Registration Number: ${registration_number}`,
            `HFR ID: ${hfr_id || 'Not Provided'}`,
            `Address: ${address}, ${city}, ${state} ${postal_code}`,
            `Submitted By: ${contact_person} (${email})`,
          ],
          stampText: 'SUBMITTED FOR MANUAL REVIEW',
        },
        {
          pageNumber: 2,
          title: 'Hospital Declaration & Bed Capacity',
          lines: [
            `Declared Bed Count: ${beds} beds`,
            `Primary Contact: ${phone}`,
            `Verification Notice: Manual document review required by a MedTrust Reviewer.`,
          ],
          stampText: 'PAGE 2 OF 2',
        },
      ];

      db.prepare(
        `INSERT INTO hospital_documents (id, hospital_id, doc_type, file_name, mime_type, pages_json, uploaded_at, status)
         VALUES (?, ?, 'Registration Certificate', ?, 'application/pdf', ?, ?, 'Submitted')`
      ).run(generateId('DOC'), hospitalId, certFileName, JSON.stringify(pages), now);

      createNotification({
        targetRole: 'reviewer',
        title: `New Hospital Registration: ${name}`,
        description: `${name} (${city}) submitted registration ${registration_number} for manual compliance review.`,
        category: 'Verification',
        relatedHospitalName: name,
        relatedId: hospitalId,
        linkRoute: '/applications',
      });

      createNotification({
        targetRole: 'admin',
        title: `New Hospital Registered: ${name}`,
        description: `${name} has submitted an onboarding application and awaits reviewer verification.`,
        category: 'Verification',
        relatedHospitalName: name,
        relatedId: hospitalId,
        linkRoute: '/hospitals',
      });

      logActivity(
        { id: userId, full_name: contact_person, role: 'hospital', hospital_id: hospitalId },
        'Submitted Hospital Registration',
        'Hospital',
        hospitalId,
        `${name} submitted registration application (${registration_number}).`
      );
    });

    tx();
    broadcastEvent('hospital_registered', { hospitalId, name });
    res.status(201).json({ ok: true, hospitalId, message: 'Registration submitted for manual reviewer verification.' });
  });

  // --- Profile & Settings ---
  router.patch('/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const fullName = String(req.body?.full_name || user.full_name).trim();
    const phone = String(req.body?.phone ?? user.phone).trim();
    const designation = String(req.body?.designation ?? user.designation).trim();
    let avatarUrl: string | null | undefined = req.body?.avatar_url;

    if (avatarUrl !== undefined) {
      if (avatarUrl === null || avatarUrl === '') {
        avatarUrl = null;
      } else if (
        typeof avatarUrl === 'string' &&
        (avatarUrl.startsWith('data:image/png;base64,') ||
          avatarUrl.startsWith('data:image/jpeg;base64,') ||
          avatarUrl.startsWith('data:image/webp;base64,') ||
          avatarUrl.startsWith('/src/assets/images/')) &&
        avatarUrl.length < 2_500_000
      ) {
        // valid safe image
      } else {
        res.status(400).json({ error: 'Invalid profile picture format or file too large (max 1.8MB).' });
        return;
      }
    } else {
      avatarUrl = user.avatar_url;
    }

    const notifPrefs = req.body?.notification_prefs
      ? JSON.stringify(req.body.notification_prefs)
      : JSON.stringify(user.notification_prefs);

    db.prepare(
      `UPDATE users SET full_name = ?, phone = ?, designation = ?, avatar_url = ?, notification_prefs_json = ? WHERE id = ?`
    ).run(fullName, phone, designation, avatarUrl, notifPrefs, user.id);

    const updated = db
      .prepare(
        `SELECT u.*, h.name as hospital_name FROM users u LEFT JOIN hospitals h ON h.id = u.hospital_id WHERE u.id = ?`
      )
      .get(user.id) as any;

    res.json({ user: formatUserRow(updated) });
  });

  router.post('/profile/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const currentPassword = String(req.body?.current_password || '');
    const newPassword = String(req.body?.new_password || '');

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as any;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    const pwdTx = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
      if (req.token) {
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, req.token);
      }
      logActivity(user, 'Changed Password', 'User', user.id, 'Account password updated and other active sessions invalidated.');
    });
    pwdTx();
    res.json({ ok: true });
  });

  // --- Dashboard (Role-Specific) ---
  router.get('/dashboard', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'admin' && !hasAdminPermission(user, 'dashboard_access')) {
      res.status(403).json({ error: 'Dashboard access is not enabled for your account.' });
      return;
    }

    const allInv = getAllEnrichedInventory(user.hospital_id);
    const announcements = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 5').all();

    if (user.role === 'admin') {
      const hospitals = db.prepare('SELECT * FROM hospitals ORDER BY created_at DESC').all() as any[];
      const pharmacistsCount = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'pharmacist'").get() as any).c;
      const medicinesCount = (db.prepare('SELECT COUNT(*) as c FROM medicines').get() as any).c;
      const activeRequestsCount = (
        db.prepare("SELECT COUNT(*) as c FROM medicine_requests WHERE status IN ('Pending','Under Review','Accepted','Partially Accepted')").get() as any
      ).c;
      const ongoingTransfersCount = (
        db.prepare("SELECT COUNT(*) as c FROM transfers WHERE status NOT IN ('Delivered','Cancelled','Rejected')").get() as any
      ).c;
      const criticalAlerts = allInv.filter((i) => i.stock_status === 'Critical' || i.is_expired);
      const recentActivities = db.prepare('SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 10').all();
      const recommendations = computeRecommendations(null);

      res.json({
        role: 'admin',
        stats: {
          totalHospitals: hospitals.length,
          verifiedHospitals: hospitals.filter((h) => h.verification_status === 'Verified').length,
          pendingApplications: hospitals.filter((h) =>
            ['Pending', 'Under Review', 'Additional Docs Required'].includes(h.verification_status)
          ).length,
          totalPharmacists: pharmacistsCount,
          totalMedicines: medicinesCount,
          activeRequests: activeRequestsCount,
          ongoingTransfers: ongoingTransfersCount,
          criticalAlerts: criticalAlerts.length,
        },
        recentHospitals: hospitals.slice(0, 5),
        recentActivities,
        criticalItems: criticalAlerts.slice(0, 6),
        recommendations: recommendations.slice(0, 6),
        announcements,
      });
      return;
    }

    if (user.role === 'reviewer') {
      const hospitals = db.prepare('SELECT * FROM hospitals ORDER BY updated_at DESC').all() as any[];
      const recentReviews = db
        .prepare(
          `SELECT r.*, h.name as hospital_name
           FROM hospital_reviews r
           JOIN hospitals h ON h.id = r.hospital_id
           ORDER BY r.created_at DESC LIMIT 8`
        )
        .all();

      res.json({
        role: 'reviewer',
        stats: {
          totalApplications: hospitals.length,
          pendingApplications: hospitals.filter((h) => h.verification_status === 'Pending').length,
          underReviewApplications: hospitals.filter((h) => h.verification_status === 'Under Review').length,
          approvedHospitals: hospitals.filter((h) => h.verification_status === 'Verified').length,
          rejectedApplications: hospitals.filter((h) => h.verification_status === 'Rejected').length,
          additionalDocsRequired: hospitals.filter((h) => h.verification_status === 'Additional Docs Required').length,
        },
        priorityApplications: hospitals.filter((h) =>
          ['Pending', 'Under Review', 'Additional Docs Required'].includes(h.verification_status)
        ),
        recentReviews,
        announcements,
      });
      return;
    }

    // Hospital or Pharmacist
    const hid = user.hospital_id;
    const myInv = allInv.filter((i) => i.hospital_id === hid);
    const incomingReqs = db
      .prepare(
        `SELECT r.*, h.name as requester_hospital_name, m.name as medicine_name, m.unit as medicine_unit
         FROM medicine_requests r
         JOIN hospitals h ON h.id = r.requester_hospital_id
         JOIN medicines m ON m.id = r.medicine_id
         WHERE r.supplier_hospital_id = ?
         ORDER BY r.updated_at DESC`
      )
      .all(hid) as any[];
    const outgoingReqs = db
      .prepare(
        `SELECT r.*, h.name as supplier_hospital_name, m.name as medicine_name, m.unit as medicine_unit
         FROM medicine_requests r
         JOIN hospitals h ON h.id = r.supplier_hospital_id
         JOIN medicines m ON m.id = r.medicine_id
         WHERE r.requester_hospital_id = ?
         ORDER BY r.updated_at DESC`
      )
      .all(hid) as any[];
    const myTransfers = db
      .prepare(
        `SELECT t.*, sh.name as sender_hospital_name, rh.name as receiver_hospital_name, m.name as medicine_name, m.unit as medicine_unit
         FROM transfers t
         JOIN hospitals sh ON sh.id = t.sender_hospital_id
         JOIN hospitals rh ON rh.id = t.receiver_hospital_id
         JOIN medicines m ON m.id = t.medicine_id
         WHERE t.sender_hospital_id = ? OR t.receiver_hospital_id = ?
         ORDER BY t.updated_at DESC`
      )
      .all(hid, hid) as any[];
    const recentStockUpdates = db
      .prepare('SELECT * FROM stock_transactions WHERE hospital_id = ? ORDER BY created_at DESC LIMIT 8')
      .all(hid);
    const hospitalInfo = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(hid) as any;
    const recommendations = computeRecommendations(hid);

    const totalStock = myInv.reduce((sum, i) => sum + i.available_quantity, 0);
    const lowStock = myInv.filter((i) => i.stock_status === 'Low Stock');
    const criticalStock = myInv.filter((i) => i.stock_status === 'Critical');
    const nearExpiry = myInv.filter((i) => i.is_near_expiry || i.is_expired);
    const surplus = myInv.filter((i) => i.stock_status === 'Surplus');
    const ongoingTransfers = myTransfers.filter((t) => !['Delivered', 'Cancelled', 'Rejected'].includes(t.status));
    const outgoingTransfers = myTransfers.filter(
      (t) => t.sender_hospital_id === hid && !['Delivered', 'Cancelled', 'Rejected'].includes(t.status)
    );

    res.json({
      role: user.role,
      hospital: hospitalInfo
        ? { ...hospitalInfo, facilities: safeJsonParse<string[]>(hospitalInfo.facilities_json, []) }
        : null,
      stats: {
        totalMedicines: myInv.length,
        totalAvailableStock: totalStock,
        lowStockCount: lowStock.length,
        criticalStockCount: criticalStock.length,
        nearExpiryCount: nearExpiry.length,
        surplusCount: surplus.length,
        incomingRequestsCount: incomingReqs.filter((r) => ['Pending', 'Under Review'].includes(r.status)).length,
        outgoingRequestsCount: outgoingReqs.filter((r) => ['Pending', 'Under Review'].includes(r.status)).length,
        ongoingTransfersCount: ongoingTransfers.length,
        outgoingTransfersCount: outgoingTransfers.length,
        pendingInventoryUpdates: lowStock.length + criticalStock.length + nearExpiry.length,
      },
      lowAndCriticalItems: [...criticalStock, ...lowStock].slice(0, 6),
      nearExpiryItems: nearExpiry.slice(0, 6),
      recentStockUpdates,
      recentIncomingRequests: incomingReqs.slice(0, 5),
      activeTransfers: ongoingTransfers.slice(0, 5),
      recommendations: recommendations.slice(0, 5),
      announcements,
    });
  });

  // --- Hospitals & Verification ---
  router.get('/hospitals', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_hospitals')) {
      res.status(403).json({ error: 'Missing permission: view_hospitals' });
      return;
    }

    const verifiedOnly = req.query.verified === 'true';
    const rows = (
      verifiedOnly
        ? db.prepare("SELECT * FROM hospitals WHERE verification_status = 'Verified' ORDER BY name ASC").all()
        : db.prepare('SELECT * FROM hospitals ORDER BY created_at DESC').all()
    ) as any[];

    const allInv = getAllEnrichedInventory(user.hospital_id);
    const allReqs = db.prepare('SELECT * FROM medicine_requests').all() as any[];
    const allTransfers = db.prepare('SELECT * FROM transfers').all() as any[];

    const hospitals = rows.map((h) => {
      const hInv = allInv.filter((i) => i.hospital_id === h.id);
      const hReqs = allReqs.filter(
        (r) =>
          (r.requester_hospital_id === h.id || r.supplier_hospital_id === h.id) &&
          ['Pending', 'Under Review'].includes(r.status)
      );
      const hTrf = allTransfers.filter(
        (t) =>
          (t.sender_hospital_id === h.id || t.receiver_hospital_id === h.id) &&
          !['Delivered', 'Cancelled', 'Rejected'].includes(t.status)
      );

      return {
        ...h,
        facilities: safeJsonParse<string[]>(h.facilities_json, []),
        stats: {
          totalMedicines: hInv.length,
          totalUnits: hInv.reduce((s, i) => s + i.available_quantity, 0),
          lowStockCount: hInv.filter((i) => i.stock_status === 'Low Stock').length,
          criticalStockCount: hInv.filter((i) => i.stock_status === 'Critical').length,
          surplusCount: hInv.filter((i) => i.stock_status === 'Surplus').length,
          nearExpiryCount: hInv.filter((i) => i.is_near_expiry || i.is_expired).length,
          activeRequestsCount: hReqs.length,
          activeTransfersCount: hTrf.length,
        },
      };
    });

    res.json({ hospitals });
  });

  router.get('/hospitals/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const id = req.params.id;
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_hospitals')) {
      res.status(403).json({ error: 'Missing permission: view_hospitals' });
      return;
    }

    const h = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(id) as any;
    if (!h) {
      res.status(404).json({ error: 'Hospital not found' });
      return;
    }

    const isAdminOrOwnHospital = user.role === 'admin' || user.hospital_id === id;
    const canViewComplianceDocs = isAdminOrOwnHospital || user.role === 'reviewer';
    const canViewOperationalDetails = isAdminOrOwnHospital;

    const docs = canViewComplianceDocs
      ? (db.prepare('SELECT * FROM hospital_documents WHERE hospital_id = ? ORDER BY uploaded_at DESC').all(id) as any[]).map(
          (d) => ({ ...d, pages: safeJsonParse(d.pages_json, []) })
        )
      : [];
    const reviews = canViewComplianceDocs
      ? (db.prepare('SELECT * FROM hospital_reviews WHERE hospital_id = ? ORDER BY created_at DESC').all(id) as any[]).map(
          (r) => ({
            ...r,
            missing_docs: safeJsonParse(r.missing_docs_json, []),
            mismatches: safeJsonParse(r.mismatches_json, []),
          })
        )
      : [];
    const inventory =
      user.role === 'reviewer'
        ? []
        : getAllEnrichedInventory(user.hospital_id).filter(
            (i) => i.hospital_id === id && (isAdminOrOwnHospital || i.hospital_verification_status === 'Verified')
          );
    const pharmacists = canViewOperationalDetails
      ? db
          .prepare("SELECT id, full_name, email, phone, designation, status, created_at FROM users WHERE role = 'pharmacist' AND hospital_id = ?")
          .all(id)
      : [];
    const requests = canViewOperationalDetails
      ? db
          .prepare(
            `SELECT r.*, rh.name as requester_hospital_name, sh.name as supplier_hospital_name, m.name as medicine_name, m.unit as medicine_unit
             FROM medicine_requests r
             JOIN hospitals rh ON rh.id = r.requester_hospital_id
             JOIN hospitals sh ON sh.id = r.supplier_hospital_id
             JOIN medicines m ON m.id = r.medicine_id
             WHERE r.requester_hospital_id = ? OR r.supplier_hospital_id = ?
             ORDER BY r.updated_at DESC LIMIT 20`
          )
          .all(id, id)
      : [];
    const transfers = canViewOperationalDetails
      ? db
          .prepare(
            `SELECT t.*, sh.name as sender_hospital_name, rh.name as receiver_hospital_name, m.name as medicine_name, m.unit as medicine_unit
             FROM transfers t
             JOIN hospitals sh ON sh.id = t.sender_hospital_id
             JOIN hospitals rh ON rh.id = t.receiver_hospital_id
             JOIN medicines m ON m.id = t.medicine_id
             WHERE t.sender_hospital_id = ? OR t.receiver_hospital_id = ?
             ORDER BY t.updated_at DESC LIMIT 20`
          )
          .all(id, id)
      : [];

    res.json({
      hospital: {
        ...h,
        facilities: safeJsonParse<string[]>(h.facilities_json, []),
        documents: docs,
        reviews,
      },
      inventory,
      pharmacists,
      requests,
      transfers,
    });
  });

  router.patch('/hospitals/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const id = req.params.id;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_hospitals');
    const isOwnHospital = user.role === 'hospital' && user.hospital_id === id;

    if (!isAdminEdit && !isOwnHospital) {
      res.status(403).json({ error: 'Not authorized to update this hospital profile.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Hospital not found' });
      return;
    }

    const body = req.body || {};
    const name = String(body.name ?? existing.name).trim();
    const contact_person = String(body.contact_person ?? existing.contact_person).trim();
    const phone = String(body.phone ?? existing.phone).trim();
    const address = String(body.address ?? existing.address).trim();
    const city = String(body.city ?? existing.city).trim();
    const state = String(body.state ?? existing.state).trim();
    const postal_code = String(body.postal_code ?? existing.postal_code).trim();
    const beds = Math.max(1, Number(body.beds ?? existing.beds));
    const hfr_id = body.hfr_id !== undefined ? String(body.hfr_id || '').trim() || null : existing.hfr_id;
    const facilitiesJson = Array.isArray(body.facilities)
      ? JSON.stringify(body.facilities.map((x: unknown) => String(x).trim()).filter(Boolean))
      : existing.facilities_json;

    // Only admin can modify account_status or verification_status directly via this route
    const account_status =
      isAdminEdit && ['Active', 'Suspended', 'Deactivated'].includes(body.account_status)
        ? body.account_status
        : existing.account_status;
    const verification_status =
      isAdminEdit &&
      ['Pending', 'Under Review', 'Verified', 'Rejected', 'Additional Docs Required'].includes(body.verification_status)
        ? body.verification_status
        : existing.verification_status;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE hospitals
       SET name = ?, contact_person = ?, phone = ?, address = ?, city = ?, state = ?,
           postal_code = ?, beds = ?, hfr_id = ?, facilities_json = ?,
           account_status = ?, verification_status = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      name,
      contact_person,
      phone,
      address,
      city,
      state,
      postal_code,
      beds,
      hfr_id,
      facilitiesJson,
      account_status,
      verification_status,
      now,
      id
    );

    logActivity(
      user,
      'Updated Hospital Profile',
      'Hospital',
      id,
      `Updated ${name} (Status: ${verification_status}, Account: ${account_status}).`
    );
    broadcastEvent('hospital_updated', { hospitalId: id });

    const updated = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(id) as any;
    res.json({ hospital: { ...updated, facilities: safeJsonParse(updated.facilities_json, []) } });
  });

  // Reviewer Application Action
  router.post('/hospitals/:id/review', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const canReview = user.role === 'reviewer' || (user.role === 'admin' && hasAdminPermission(user, 'edit_hospitals'));
    if (!canReview) {
      res.status(403).json({ error: 'Only authorized reviewers can submit verification decisions.' });
      return;
    }

    const hospitalId = req.params.id;
    const hospital = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(hospitalId) as any;
    if (!hospital) {
      res.status(404).json({ error: 'Hospital application not found.' });
      return;
    }

    const action = String(req.body?.action || '').trim();
    const comments = String(req.body?.comments || '').trim();
    const missingDocs = Array.isArray(req.body?.missing_docs) ? req.body.missing_docs.map(String) : [];
    const mismatches = Array.isArray(req.body?.mismatches) ? req.body.mismatches.map(String) : [];

    const statusMap: Record<string, string> = {
      Approved: 'Verified',
      Rejected: 'Rejected',
      'Requested Additional Documents': 'Additional Docs Required',
      'Marked Under Review': 'Under Review',
      'Comment Added': hospital.verification_status,
    };

    if (!statusMap[action]) {
      res.status(400).json({ error: 'Invalid review action.' });
      return;
    }
    if (!comments) {
      res.status(400).json({ error: 'Please provide review comments before submitting.' });
      return;
    }

    const newStatus = statusMap[action];
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare('UPDATE hospitals SET verification_status = ?, updated_at = ? WHERE id = ?').run(
        newStatus,
        now,
        hospitalId
      );

      db.prepare(
        `INSERT INTO hospital_reviews (id, hospital_id, reviewer_id, reviewer_name, action, comments, missing_docs_json, mismatches_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        generateId('REV'),
        hospitalId,
        user.id,
        user.full_name,
        action,
        comments,
        JSON.stringify(missingDocs),
        JSON.stringify(mismatches),
        now
      );

      if (action === 'Approved') {
        db.prepare("UPDATE hospital_documents SET status = 'Verified' WHERE hospital_id = ? AND status = 'Submitted'").run(
          hospitalId
        );
      }

      createNotification({
        targetHospitalId: hospitalId,
        title: `Application Update: ${action}`,
        description: `${user.full_name} reviewed your hospital registration (${newStatus}). Note: ${comments}`,
        category: 'Verification',
        relatedHospitalName: hospital.name,
        relatedId: hospitalId,
        linkRoute: '/profile',
      });

      createNotification({
        targetRole: 'admin',
        title: `Hospital Review: ${hospital.name} — ${action}`,
        description: `${user.full_name} updated ${hospital.name} verification status to ${newStatus}.`,
        category: 'Verification',
        relatedHospitalName: hospital.name,
        relatedId: hospitalId,
        linkRoute: '/hospitals',
      });

      logActivity(
        user,
        `Hospital Review: ${action}`,
        'Hospital',
        hospitalId,
        `${hospital.name} marked ${newStatus}. Comments: ${comments}`
      );
    });

    tx();
    broadcastEvent('hospital_reviewed', { hospitalId, status: newStatus });
    res.json({ ok: true, verification_status: newStatus });
  });

  router.patch('/hospitals/:id/documents/:docId', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role !== 'reviewer' && !(user.role === 'admin' && hasAdminPermission(user, 'edit_hospitals'))) {
      res.status(403).json({ error: 'Only reviewers can update document verification statuses.' });
      return;
    }
    const status = String(req.body?.status || '');
    const note = String(req.body?.reviewer_note || '').trim() || null;
    if (!['Submitted', 'Verified', 'Flagged', 'Missing'].includes(status)) {
      res.status(400).json({ error: 'Invalid document status.' });
      return;
    }
    db.prepare('UPDATE hospital_documents SET status = ?, reviewer_note = ? WHERE id = ? AND hospital_id = ?').run(
      status,
      note,
      req.params.docId,
      req.params.id
    );
    broadcastEvent('document_updated', { hospitalId: req.params.id, docId: req.params.docId });
    res.json({ ok: true });
  });

  // --- Medicines & Inventory ---
  router.get('/medicines', requireAuth, (_req: AuthedRequest, res: Response) => {
    const medicines = db.prepare('SELECT * FROM medicines ORDER BY name ASC').all();
    res.json({ medicines });
  });

  router.get('/inventory', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'reviewer') {
      res.status(403).json({ error: 'Compliance reviewers do not have access to hospital inventory records.' });
      return;
    }
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_inventory')) {
      res.status(403).json({ error: 'Missing permission: view_inventory' });
      return;
    }

    const scope = String(req.query.scope || 'all');
    const hospitalIdParam = typeof req.query.hospital_id === 'string' ? req.query.hospital_id : null;
    let items = getAllEnrichedInventory(user.hospital_id);

    if (scope === 'mine' && user.hospital_id) {
      items = items.filter((i) => i.hospital_id === user.hospital_id);
    } else if (scope === 'network') {
      items = items.filter(
        (i) => i.hospital_verification_status === 'Verified' && (!user.hospital_id || i.hospital_id !== user.hospital_id)
      );
    } else if (hospitalIdParam) {
      items = items.filter((i) => i.hospital_id === hospitalIdParam);
    }

    res.json({ inventory: items });
  });

  router.post('/inventory', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_inventory');
    const isHospitalStaff = user.role === 'hospital' || user.role === 'pharmacist';
    if (!isAdminEdit && !isHospitalStaff) {
      res.status(403).json({ error: 'Not authorized to add inventory.' });
      return;
    }

    const body = req.body || {};
    const requestedHospitalId = body.hospital_id ? String(body.hospital_id).trim() : '';
    if (!isAdminEdit && requestedHospitalId && requestedHospitalId !== user.hospital_id) {
      res.status(403).json({ error: 'You can only add inventory to your own hospital.' });
      return;
    }
    const targetHospitalId = isAdminEdit ? requestedHospitalId : user.hospital_id;
    if (!targetHospitalId) {
      res.status(400).json({ error: 'Hospital ID is required.' });
      return;
    }

    const hospital = db.prepare('SELECT id, name FROM hospitals WHERE id = ?').get(targetHospitalId) as any;
    if (!hospital) {
      res.status(404).json({ error: 'Target hospital not found.' });
      return;
    }

    let medicineId = String(body.medicine_id || '').trim();
    const customName = String(body.medicine_name || '').trim();
    const category = String(body.category || 'Emergency & Critical Care').trim();
    const genericName = String(body.generic_name || customName).trim();
    const dosageForm = String(body.dosage_form || 'Vial').trim();
    const strength = String(body.strength || 'Standard').trim();
    const unit = String(body.unit || 'Units').trim();

    const batchNumber = String(body.batch_number || '').trim().toUpperCase();
    const manufacturer = String(body.manufacturer || '').trim();
    const availableQuantity = Number(body.available_quantity);
    const minimumRequired = Number(body.minimum_required);
    const avgDaily = Math.max(0.5, Number(body.avg_daily_consumption) || 8);
    const leadTime = Math.max(1, Number(body.lead_time_days) || 4);
    const expiryDate = String(body.expiry_date || '').trim();
    const reason = String(body.reason || 'Initial stock entry').trim();

    if (!batchNumber || !manufacturer || !expiryDate || isNaN(Date.parse(expiryDate))) {
      res.status(400).json({ error: 'Valid batch number, manufacturer, and expiry date are required.' });
      return;
    }
    if (!Number.isFinite(availableQuantity) || availableQuantity < 0 || !Number.isFinite(minimumRequired) || minimumRequired < 0) {
      res.status(400).json({ error: 'Quantities must be zero or positive numbers.' });
      return;
    }

    const now = new Date().toISOString();
    let createdInvId = '';

    try {
      const tx = db.transaction(() => {
        let med: any = medicineId ? db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId) : null;
        if (!med) {
          if (!customName) {
            throw new Error('Select an existing medicine or provide a new medicine name.');
          }
          med = db.prepare('SELECT * FROM medicines WHERE LOWER(name) = LOWER(?)').get(customName) as any;
          if (!med) {
            medicineId = generateId('MED');
            db.prepare(
              `INSERT INTO medicines (id, name, generic_name, category, dosage_form, strength, unit, is_essential)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
            ).run(medicineId, customName, genericName || customName, category, dosageForm, strength, unit);
            med = db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId);
          } else {
            medicineId = med.id;
          }
        }

        const dup = db
          .prepare('SELECT id FROM inventory WHERE hospital_id = ? AND medicine_id = ? AND batch_number = ?')
          .get(targetHospitalId, medicineId, batchNumber);
        if (dup) {
          throw new Error(`Batch ${batchNumber} for ${med.name} already exists. Use Stock Updates to adjust quantity.`);
        }

        createdInvId = generateId('INV');
        db.prepare(
          `INSERT INTO inventory (
            id, hospital_id, medicine_id, batch_number, manufacturer,
            available_quantity, minimum_required, avg_daily_consumption, lead_time_days,
            expiry_date, last_updated_at, last_updated_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          createdInvId,
          targetHospitalId,
          medicineId,
          batchNumber,
          manufacturer,
          Math.floor(availableQuantity),
          Math.floor(minimumRequired),
          avgDaily,
          leadTime,
          expiryDate,
          now,
          user.full_name
        );

        db.prepare(
          `INSERT INTO stock_transactions (
            id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
            batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
            expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
            related_request_id, related_transfer_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'Stock Added', ?, ?, ?, ?, NULL, NULL, ?)`
        ).run(
          generateId('TXN'),
          targetHospitalId,
          createdInvId,
          medicineId,
          med.name,
          med.category,
          batchNumber,
          manufacturer,
          Math.floor(availableQuantity),
          Math.floor(availableQuantity),
          expiryDate,
          reason,
          body.supporting_doc ? String(body.supporting_doc).trim() : null,
          user.id,
          user.full_name,
          now
        );

        logActivity(
          user,
          'Added Medicine Inventory',
          'Inventory',
          createdInvId,
          `Added ${Math.floor(availableQuantity)} ${med.unit} of ${med.name} (Batch ${batchNumber}) to ${hospital.name}.`
        );

        const invRow = db
          .prepare(
            `SELECT i.*, m.name as medicine_name, m.generic_name, m.category, m.dosage_form, m.strength, m.unit
             FROM inventory i JOIN medicines m ON m.id = i.medicine_id WHERE i.id = ?`
          )
          .get(createdInvId);
        checkStockAlerts(targetHospitalId, hospital.name, invRow);
      });

      tx();
      captureDailyInventorySnapshots();
      invalidateAiCache();
      broadcastEvent('inventory_updated', { hospitalId: targetHospitalId, inventoryId: createdInvId });
      res.status(201).json({ ok: true, id: createdInvId });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to add inventory.' });
    }
  });

  // --- Dedicated Stock Updates Module ---
  router.post('/stock-updates', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_inventory');
    const isHospitalStaff = user.role === 'hospital' || user.role === 'pharmacist';
    if (!isAdminEdit && !isHospitalStaff) {
      res.status(403).json({ error: 'Not authorized to record stock updates.' });
      return;
    }

    const body = req.body || {};
    const inventoryId = String(body.inventory_id || '').trim();
    const updatedQuantity = Number(body.updated_quantity);
    const updateType = String(body.update_type || '').trim();
    const reason = String(body.reason || '').trim();
    const validTypes = [
      'Stock Added',
      'Stock Reduced',
      'Inventory Correction',
      'Medicine Received',
      'Medicine Dispatched',
      'Medicine Expired',
      'Damaged Stock',
    ];

    if (!inventoryId || !validTypes.includes(updateType) || !reason) {
      res.status(400).json({ error: 'Inventory item, valid update type, and reason are required.' });
      return;
    }
    if (!Number.isFinite(updatedQuantity) || updatedQuantity < 0) {
      res.status(400).json({ error: 'Updated quantity cannot be negative.' });
      return;
    }

    const inv = db
      .prepare(
        `SELECT i.*, m.name as medicine_name, m.generic_name, m.category, m.dosage_form, m.strength, m.unit, h.name as hospital_name
         FROM inventory i
         JOIN medicines m ON m.id = i.medicine_id
         JOIN hospitals h ON h.id = i.hospital_id
         WHERE i.id = ?`
      )
      .get(inventoryId) as any;

    if (!inv) {
      res.status(404).json({ error: 'Inventory record not found.' });
      return;
    }
    if (!isAdminEdit && inv.hospital_id !== user.hospital_id) {
      res.status(403).json({ error: 'You can only update inventory belonging to your hospital.' });
      return;
    }

    const newBatch = String(body.batch_number || inv.batch_number).trim().toUpperCase();
    const newManufacturer = String(body.manufacturer || inv.manufacturer).trim();
    const newExpiry = String(body.expiry_date || inv.expiry_date).trim();
    const newMinReq =
      body.minimum_required !== undefined && Number.isFinite(Number(body.minimum_required)) && Number(body.minimum_required) >= 0
        ? Math.floor(Number(body.minimum_required))
        : inv.minimum_required;

    if (isNaN(Date.parse(newExpiry))) {
      res.status(400).json({ error: 'Invalid expiry date format.' });
      return;
    }

    const prevQty = Number(inv.available_quantity);
    const nextQty = Math.floor(updatedQuantity);
    const diff = nextQty - prevQty;
    const now = new Date().toISOString();
    const txnId = generateId('TXN');

    try {
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE inventory
           SET available_quantity = ?, batch_number = ?, manufacturer = ?, expiry_date = ?,
               minimum_required = ?, last_updated_at = ?, last_updated_by = ?
           WHERE id = ?`
        ).run(nextQty, newBatch, newManufacturer, newExpiry, newMinReq, now, user.full_name, inventoryId);

        db.prepare(
          `INSERT INTO stock_transactions (
            id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
            batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
            expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
            related_request_id, related_transfer_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          txnId,
          inv.hospital_id,
          inventoryId,
          inv.medicine_id,
          inv.medicine_name,
          inv.category,
          newBatch,
          newManufacturer,
          prevQty,
          nextQty,
          diff,
          newExpiry,
          updateType,
          reason,
          body.supporting_doc ? String(body.supporting_doc).trim() : null,
          user.id,
          user.full_name,
          body.related_request_id ? String(body.related_request_id).trim() : null,
          body.related_transfer_id ? String(body.related_transfer_id).trim() : null,
          now
        );

        // Unusual large stock drop notification
        if (prevQty > 0 && diff < 0 && Math.abs(diff) >= prevQty * 0.5 && Math.abs(diff) >= 25) {
          createNotification({
            targetHospitalId: inv.hospital_id,
            title: `Unusual Stock Drop: ${inv.medicine_name}`,
            description: `${user.full_name} recorded a ${Math.abs(diff)} ${inv.unit} decrease (${prevQty} → ${nextQty}) for batch ${newBatch}.`,
            category: 'Stock',
            relatedHospitalName: inv.hospital_name,
            relatedId: txnId,
            linkRoute: '/stock-updates',
          });
        }

        const refreshed = db
          .prepare(
            `SELECT i.*, m.name as medicine_name, m.generic_name, m.category, m.dosage_form, m.strength, m.unit
             FROM inventory i JOIN medicines m ON m.id = i.medicine_id WHERE i.id = ?`
          )
          .get(inventoryId);
        checkStockAlerts(inv.hospital_id, inv.hospital_name, refreshed);

        logActivity(
          user,
          `Stock Update (${updateType})`,
          'Inventory',
          inventoryId,
          `${inv.medicine_name} (${newBatch}): ${prevQty} → ${nextQty} (${diff >= 0 ? '+' : ''}${diff}). Reason: ${reason}`
        );
      });

      tx();
      if ((updateType === 'Stock Reduced' || updateType === 'Medicine Dispatched') && diff < 0) {
        recordConsumptionEntry({
          hospitalId: inv.hospital_id,
          medicineId: inv.medicine_id,
          inventoryId,
          recordDate: now.slice(0, 10),
          quantityConsumed: Math.abs(diff),
          closingStock: nextQty,
          source: 'transaction',
          notes: reason,
          recordedByName: user.full_name,
        });
      }
      captureDailyInventorySnapshots();
      invalidateAiCache();
      broadcastEvent('stock_updated', { hospitalId: inv.hospital_id, inventoryId, txnId });
      res.json({ ok: true, transactionId: txnId, previous_quantity: prevQty, updated_quantity: nextQty, quantity_difference: diff });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not save stock update.' });
    }
  });

  router.get('/stock-transactions', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'reviewer') {
      res.status(403).json({ error: 'Compliance reviewers do not have access to hospital stock transaction ledgers.' });
      return;
    }
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_inventory')) {
      res.status(403).json({ error: 'Missing permission: view_inventory' });
      return;
    }

    let rows: any[];
    if (user.role === 'hospital' || user.role === 'pharmacist') {
      rows = db
        .prepare(
          `SELECT t.*, h.name as hospital_name
           FROM stock_transactions t
           JOIN hospitals h ON h.id = t.hospital_id
           WHERE t.hospital_id = ?
           ORDER BY t.created_at DESC`
        )
        .all(user.hospital_id) as any[];
    } else {
      rows = db
        .prepare(
          `SELECT t.*, h.name as hospital_name
           FROM stock_transactions t
           JOIN hospitals h ON h.id = t.hospital_id
           ORDER BY t.created_at DESC`
        )
        .all() as any[];
    }

    res.json({ transactions: rows });
  });

  // --- CSV / Excel Bulk Import ---
  router.post('/inventory/bulk-import', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const isAdminEdit = user.role === 'admin' && hasAdminPermission(user, 'edit_inventory');
    const isHospitalStaff = user.role === 'hospital' || user.role === 'pharmacist';
    if (!isAdminEdit && !isHospitalStaff) {
      res.status(403).json({ error: 'Not authorized to import inventory.' });
      return;
    }

    const requestedHospitalId = req.body?.hospital_id ? String(req.body.hospital_id).trim() : '';
    if (!isAdminEdit && requestedHospitalId && requestedHospitalId !== user.hospital_id) {
      res.status(403).json({ error: 'You can only import inventory for your own hospital.' });
      return;
    }
    const targetHospitalId = isAdminEdit ? requestedHospitalId : user.hospital_id;
    const mode = req.body?.mode === 'update_existing' ? 'update_existing' : 'add_new';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    if (!targetHospitalId || rows.length === 0) {
      res.status(400).json({ error: 'Hospital and at least one inventory row are required.' });
      return;
    }
    if (rows.length > 500) {
      res.status(400).json({ error: 'Bulk import is limited to 500 rows per upload.' });
      return;
    }

    const hospital = db.prepare('SELECT id, name FROM hospitals WHERE id = ?').get(targetHospitalId) as any;
    if (!hospital) {
      res.status(404).json({ error: 'Hospital not found.' });
      return;
    }

    const now = new Date().toISOString();
    let addedCount = 0;
    let updatedCount = 0;
    const errors: { rowIndex: number; medicine: string; batch: string; error: string }[] = [];
    const seenKeys = new Set<string>();

    const tx = db.transaction(() => {
      rows.forEach((r: any, idx: number) => {
        const rowNum = idx + 1;
        const medName = String(r.medicine_name || '').trim();
        const category = String(r.category || 'Emergency & Critical Care').trim();
        const batch = String(r.batch_number || '').trim().toUpperCase();
        const manufacturer = String(r.manufacturer || '').trim();
        const qty = Number(r.available_quantity);
        const minReq = Number(r.minimum_required);
        const expiry = String(r.expiry_date || '').trim();
        const unit = String(r.unit || 'Units').trim();

        if (!medName || !batch || !manufacturer || !expiry) {
          errors.push({ rowIndex: rowNum, medicine: medName || '(missing)', batch: batch || '(missing)', error: 'Missing required field (medicine name, batch, manufacturer, or expiry date).' });
          return;
        }
        if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(minReq) || minReq < 0) {
          errors.push({ rowIndex: rowNum, medicine: medName, batch, error: 'Invalid quantity or minimum required value (must be ≥ 0).' });
          return;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || isNaN(Date.parse(expiry))) {
          errors.push({ rowIndex: rowNum, medicine: medName, batch, error: 'Invalid expiry date (expected YYYY-MM-DD).' });
          return;
        }
        const key = `${medName.toLowerCase()}::${batch}`;
        if (seenKeys.has(key)) {
          errors.push({ rowIndex: rowNum, medicine: medName, batch, error: 'Duplicate medicine + batch row in uploaded file.' });
          return;
        }
        seenKeys.add(key);

        let med = db.prepare('SELECT * FROM medicines WHERE LOWER(name) = LOWER(?)').get(medName) as any;
        if (!med) {
          const medId = generateId('MED');
          db.prepare(
            `INSERT INTO medicines (id, name, generic_name, category, dosage_form, strength, unit, is_essential)
             VALUES (?, ?, ?, ?, 'Unit', 'Standard', ?, 1)`
          ).run(medId, medName, medName, category, unit);
          med = db.prepare('SELECT * FROM medicines WHERE id = ?').get(medId);
        }

        const existingInv = db
          .prepare('SELECT * FROM inventory WHERE hospital_id = ? AND medicine_id = ? AND batch_number = ?')
          .get(targetHospitalId, med.id, batch) as any;

        if (existingInv) {
          if (mode === 'add_new') {
            errors.push({
              rowIndex: rowNum,
              medicine: medName,
              batch,
              error: 'Duplicate batch already exists in inventory (skipped in Add New mode).',
            });
            return;
          }
          const prevQty = Number(existingInv.available_quantity);
          const nextQty = Math.floor(qty);
          db.prepare(
            `UPDATE inventory SET available_quantity = ?, minimum_required = ?, manufacturer = ?, expiry_date = ?, last_updated_at = ?, last_updated_by = ? WHERE id = ?`
          ).run(nextQty, Math.floor(minReq), manufacturer, expiry, now, user.full_name, existingInv.id);

          db.prepare(
            `INSERT INTO stock_transactions (
              id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
              batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
              expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
              related_request_id, related_transfer_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Inventory Correction', 'Bulk CSV/Excel import update', NULL, ?, ?, NULL, NULL, ?)`
          ).run(
            generateId('TXN'),
            targetHospitalId,
            existingInv.id,
            med.id,
            med.name,
            med.category,
            batch,
            manufacturer,
            prevQty,
            nextQty,
            nextQty - prevQty,
            expiry,
            user.id,
            user.full_name,
            now
          );
          updatedCount++;
        } else {
          const invId = generateId('INV');
          db.prepare(
            `INSERT INTO inventory (
              id, hospital_id, medicine_id, batch_number, manufacturer,
              available_quantity, minimum_required, avg_daily_consumption, lead_time_days,
              expiry_date, last_updated_at, last_updated_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 8, 4, ?, ?, ?)`
          ).run(invId, targetHospitalId, med.id, batch, manufacturer, Math.floor(qty), Math.floor(minReq), expiry, now, user.full_name);

          db.prepare(
            `INSERT INTO stock_transactions (
              id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
              batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
              expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
              related_request_id, related_transfer_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'Stock Added', 'Bulk CSV/Excel import', NULL, ?, ?, NULL, NULL, ?)`
          ).run(
            generateId('TXN'),
            targetHospitalId,
            invId,
            med.id,
            med.name,
            med.category,
            batch,
            manufacturer,
            Math.floor(qty),
            Math.floor(qty),
            expiry,
            user.id,
            user.full_name,
            now
          );
          addedCount++;
        }
      });

      if (addedCount > 0 || updatedCount > 0) {
        logActivity(
          user,
          'Bulk Inventory Import',
          'Inventory',
          targetHospitalId,
          `Imported CSV/Excel for ${hospital.name}: ${addedCount} added, ${updatedCount} updated, ${errors.length} skipped/errors.`
        );
      }
    });

    tx();
    captureDailyInventorySnapshots();
    invalidateAiCache();
    broadcastEvent('inventory_updated', { hospitalId: targetHospitalId });
    res.json({
      ok: true,
      summary: {
        totalRows: rows.length,
        addedCount,
        updatedCount,
        errorCount: errors.length,
      },
      errors,
    });
  });

  // --- Medicine Requests (Canonical Synchronized Record) ---
  router.get('/requests', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'reviewer') {
      res.status(403).json({ error: 'Compliance reviewers do not have access to hospital medicine requests.' });
      return;
    }
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_requests')) {
      res.status(403).json({ error: 'Missing permission: view_requests' });
      return;
    }

    const scope = String(req.query.scope || 'all');
    const baseQuery = `
      SELECT r.*,
             rh.name as requester_hospital_name, rh.phone as requester_phone, rh.contact_person as requester_contact,
             sh.name as supplier_hospital_name, sh.phone as supplier_phone, sh.contact_person as supplier_contact,
             m.name as medicine_name, m.category as medicine_category, m.unit as medicine_unit,
             (SELECT t.id FROM transfers t WHERE t.request_id = r.id ORDER BY t.created_at DESC LIMIT 1) as transfer_id
      FROM medicine_requests r
      JOIN hospitals rh ON rh.id = r.requester_hospital_id
      JOIN hospitals sh ON sh.id = r.supplier_hospital_id
      JOIN medicines m ON m.id = r.medicine_id
    `;

    let rows: any[] = [];
    if (user.role === 'hospital' || user.role === 'pharmacist') {
      if (scope === 'incoming') {
        rows = db.prepare(`${baseQuery} WHERE r.supplier_hospital_id = ? ORDER BY r.updated_at DESC`).all(user.hospital_id) as any[];
      } else if (scope === 'outgoing') {
        rows = db.prepare(`${baseQuery} WHERE r.requester_hospital_id = ? ORDER BY r.updated_at DESC`).all(user.hospital_id) as any[];
      } else {
        rows = db
          .prepare(`${baseQuery} WHERE r.requester_hospital_id = ? OR r.supplier_hospital_id = ? ORDER BY r.updated_at DESC`)
          .all(user.hospital_id, user.hospital_id) as any[];
      }
    } else {
      rows = db.prepare(`${baseQuery} ORDER BY r.updated_at DESC`).all() as any[];
    }

    res.json({
      requests: rows.map((r) => ({
        ...r,
        action_history: safeJsonParse(r.action_history_json, []),
      })),
    });
  });

  router.post('/requests', requireAuth, requireRoles('hospital', 'pharmacist'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const requesterHospitalId = user.hospital_id!;
    const supplierHospitalId = String(req.body?.supplier_hospital_id || '').trim();
    const medicineId = String(req.body?.medicine_id || '').trim();
    const inventoryId = bodyStrOrNull(req.body?.inventory_id);
    const requestedQty = Math.floor(Number(req.body?.requested_quantity));
    const urgency = ['Routine', 'High', 'Critical'].includes(req.body?.urgency) ? req.body.urgency : 'High';
    const reason = String(req.body?.reason || '').trim();

    if (!supplierHospitalId || !medicineId || !Number.isFinite(requestedQty) || requestedQty <= 0 || !reason) {
      res.status(400).json({ error: 'Supplier hospital, medicine, positive quantity, and reason are required.' });
      return;
    }
    if (supplierHospitalId === requesterHospitalId) {
      res.status(400).json({ error: 'Cannot submit a medicine request to your own hospital.' });
      return;
    }

    const reqHosp = db.prepare('SELECT id, name, verification_status FROM hospitals WHERE id = ?').get(requesterHospitalId) as any;
    const supHosp = db.prepare('SELECT id, name, verification_status FROM hospitals WHERE id = ?').get(supplierHospitalId) as any;
    const med = db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId) as any;

    if (!reqHosp || !supHosp || !med) {
      res.status(404).json({ error: 'Hospital or medicine record not found.' });
      return;
    }
    if (reqHosp.verification_status !== 'Verified') {
      res.status(403).json({ error: 'Only verified hospitals can submit medicine redistribution requests.' });
      return;
    }
    if (supHosp.verification_status !== 'Verified') {
      res.status(400).json({ error: 'Medicine requests can only be sent to verified network hospitals.' });
      return;
    }

    const reqId = generateId('REQ');
    const now = new Date().toISOString();
    const history = [
      {
        timestamp: now,
        actorName: user.full_name,
        actorRole: user.role,
        action: 'Submitted Request',
        note: `Requested ${requestedQty} ${med.unit} (${urgency} urgency). Reason: ${reason}`,
      },
    ];

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO medicine_requests (
          id, requester_hospital_id, supplier_hospital_id, medicine_id, inventory_id,
          requested_quantity, approved_quantity, suggested_quantity, urgency, reason,
          status, supplier_note, created_by_id, created_by_name, action_history_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 'Pending', NULL, ?, ?, ?, ?, ?)`
      ).run(
        reqId,
        requesterHospitalId,
        supplierHospitalId,
        medicineId,
        inventoryId,
        requestedQty,
        urgency,
        reason,
        user.id,
        user.full_name,
        JSON.stringify(history),
        now,
        now
      );

      createNotification({
        targetHospitalId: supplierHospitalId,
        title: `New Medicine Request (${reqId})`,
        description: `${reqHosp.name} requested ${requestedQty} ${med.unit} of ${med.name} (${urgency} urgency).`,
        category: 'Request',
        relatedHospitalName: reqHosp.name,
        relatedId: reqId,
        linkRoute: '/incoming-requests',
      });

      createNotification({
        targetRole: 'admin',
        title: `Medicine Request Created (${reqId})`,
        description: `${reqHosp.name} requested ${requestedQty} ${med.unit} of ${med.name} from ${supHosp.name}.`,
        category: 'Request',
        relatedHospitalName: reqHosp.name,
        relatedId: reqId,
        linkRoute: '/requests',
      });

      logActivity(
        user,
        'Created Medicine Request',
        'Request',
        reqId,
        `${reqHosp.name} requested ${requestedQty} ${med.unit} of ${med.name} from ${supHosp.name} (${urgency}).`
      );
    });

    tx();
    invalidateAiCache();
    broadcastEvent('request_created', { requestId: reqId, requesterHospitalId, supplierHospitalId });
    res.status(201).json({ ok: true, id: reqId });
  });

  router.post('/requests/:id/action', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const reqId = req.params.id;
    const action = String(req.body?.action || '').trim();
    const note = String(req.body?.note || '').trim();
    const approvedQtyInput = req.body?.approved_quantity !== undefined ? Math.floor(Number(req.body.approved_quantity)) : null;
    const suggestedQtyInput = req.body?.suggested_quantity !== undefined ? Math.floor(Number(req.body.suggested_quantity)) : null;

    const validActions = ['Accept', 'Partially Accept', 'Reject', 'Suggest Quantity', 'Mark Under Review', 'Cancel'];
    if (!validActions.includes(action)) {
      res.status(400).json({ error: 'Invalid request action.' });
      return;
    }

    let createdTransferId: string | null = null;
    let newStatus = '';

    try {
      const tx = db.transaction(() => {
        const record = db
          .prepare(
            `SELECT r.*, rh.name as requester_name, sh.name as supplier_name, m.name as medicine_name, m.unit as medicine_unit
             FROM medicine_requests r
             JOIN hospitals rh ON rh.id = r.requester_hospital_id
             JOIN hospitals sh ON sh.id = r.supplier_hospital_id
             JOIN medicines m ON m.id = r.medicine_id
             WHERE r.id = ?`
          )
          .get(reqId) as any;

        if (!record) throw new Error('Medicine request not found.');

        const isSupplier = (user.role === 'hospital' || user.role === 'pharmacist') && user.hospital_id === record.supplier_hospital_id;
        const isRequester = (user.role === 'hospital' || user.role === 'pharmacist') && user.hospital_id === record.requester_hospital_id;
        const isAdminManage = user.role === 'admin' && hasAdminPermission(user, 'manage_transfers');

        if (action === 'Cancel') {
          if (!isRequester && !isAdminManage) throw new Error('Only the requesting hospital can cancel this request.');
          if (!['Pending', 'Under Review'].includes(record.status)) {
            throw new Error(`Cannot cancel a request that is already ${record.status}.`);
          }
        } else {
          if (!isSupplier && !isAdminManage) throw new Error('Only the supplying hospital or its pharmacist can respond to this request.');
          if (!['Pending', 'Under Review'].includes(record.status)) {
            throw new Error(`This request has already been processed (current status: ${record.status}).`);
          }
        }

        const now = new Date().toISOString();
        const history = safeJsonParse<any[]>(record.action_history_json, []);
        let approvedQty: number | null = record.approved_quantity;
        let suggestedQty: number | null = record.suggested_quantity;

        if (action === 'Accept' || action === 'Partially Accept') {
          const qtyToApprove =
            action === 'Accept'
              ? Number(record.requested_quantity)
              : approvedQtyInput && approvedQtyInput > 0 && approvedQtyInput < Number(record.requested_quantity)
              ? approvedQtyInput
              : 0;

          if (qtyToApprove <= 0) {
            throw new Error('For Partial Acceptance, specify an approved quantity greater than 0 and less than requested.');
          }

          // Find non-expired source batch with sufficient available stock
          const today = now.slice(0, 10);
          let sourceBatch: any = null;
          if (record.inventory_id) {
            sourceBatch = db
              .prepare('SELECT * FROM inventory WHERE id = ? AND hospital_id = ?')
              .get(record.inventory_id, record.supplier_hospital_id);
          }
          if (!sourceBatch || sourceBatch.expiry_date <= today || sourceBatch.available_quantity < qtyToApprove) {
            sourceBatch = db
              .prepare(
                `SELECT * FROM inventory
                 WHERE hospital_id = ? AND medicine_id = ? AND expiry_date > ? AND available_quantity >= ?
                 ORDER BY expiry_date ASC LIMIT 1`
              )
              .get(record.supplier_hospital_id, record.medicine_id, today, qtyToApprove);
          }

          if (!sourceBatch) {
            throw new Error(
              `No non-expired batch with at least ${qtyToApprove} ${record.medicine_unit} available at ${record.supplier_name}. Expired medicines cannot be transferred.`
            );
          }

          // Check permitted stock guard: do not drop below 25% of minimum_required if hospital has safety reserve
          const safetyFloor = Math.floor(sourceBatch.minimum_required * 0.25);
          if (sourceBatch.available_quantity - qtyToApprove < safetyFloor && sourceBatch.available_quantity >= sourceBatch.minimum_required) {
            throw new Error(
              `Approving ${qtyToApprove} ${record.medicine_unit} would breach minimum permitted reserve (${safetyFloor} ${record.medicine_unit}). Try Partial Accept with up to ${sourceBatch.available_quantity - safetyFloor} ${record.medicine_unit}.`
            );
          }

          newStatus = action === 'Accept' ? 'Accepted' : 'Partially Accepted';
          approvedQty = qtyToApprove;

          // Assign responsible pharmacist at supplier hospital
          const supplierPharmacist = db
            .prepare("SELECT id, full_name FROM users WHERE role = 'pharmacist' AND hospital_id = ? AND status = 'Active' LIMIT 1")
            .get(record.supplier_hospital_id) as any;

          createdTransferId = generateId('TRF');
          const transferTimeline = [
            {
              timestamp: now,
              actorName: user.full_name,
              actorRole: user.role,
              action: 'Transfer Created',
              note: `Created from ${reqId} (${qtyToApprove} ${record.medicine_unit}, Batch ${sourceBatch.batch_number}).`,
            },
          ];

          db.prepare(
            `INSERT INTO transfers (
              id, request_id, sender_hospital_id, receiver_hospital_id, medicine_id,
              source_inventory_id, batch_number, manufacturer, expiry_date, quantity,
              status, responsible_pharmacist_id, responsible_pharmacist_name, notes,
              inventory_settled, timeline_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Accepted', ?, ?, ?, 0, ?, ?, ?)`
          ).run(
            createdTransferId,
            reqId,
            record.supplier_hospital_id,
            record.requester_hospital_id,
            record.medicine_id,
            sourceBatch.id,
            sourceBatch.batch_number,
            sourceBatch.manufacturer,
            sourceBatch.expiry_date,
            qtyToApprove,
            supplierPharmacist?.id || user.id,
            supplierPharmacist?.full_name || user.full_name,
            note || `Approved transfer of ${qtyToApprove} ${record.medicine_unit} for ${record.requester_name}.`,
            JSON.stringify(transferTimeline),
            now,
            now
          );

          history.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: newStatus,
            note: `Approved ${qtyToApprove} ${record.medicine_unit}. Transfer ${createdTransferId} created. ${note}`.trim(),
          });

          createNotification({
            targetHospitalId: record.requester_hospital_id,
            title: `Request ${newStatus}: ${record.medicine_name}`,
            description: `${record.supplier_name} approved ${qtyToApprove} ${record.medicine_unit} (${reqId}). Transfer ${createdTransferId} is now scheduled.`,
            category: 'Request',
            relatedHospitalName: record.supplier_name,
            relatedId: createdTransferId,
            linkRoute: '/transfers',
          });

          createNotification({
            targetHospitalId: record.supplier_hospital_id,
            title: `Transfer Created (${createdTransferId})`,
            description: `Prepare ${qtyToApprove} ${record.medicine_unit} of ${record.medicine_name} (Batch ${sourceBatch.batch_number}) for ${record.requester_name}.`,
            category: 'Transfer',
            relatedHospitalName: record.requester_name,
            relatedId: createdTransferId,
            linkRoute: '/transfers',
          });
        } else if (action === 'Reject') {
          newStatus = 'Rejected';
          history.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: 'Rejected',
            note: note || 'Request declined by supplying hospital.',
          });
          createNotification({
            targetHospitalId: record.requester_hospital_id,
            title: `Request Rejected (${reqId})`,
            description: `${record.supplier_name} could not fulfill ${record.requested_quantity} ${record.medicine_unit} of ${record.medicine_name}. ${note}`,
            category: 'Request',
            relatedHospitalName: record.supplier_name,
            relatedId: reqId,
            linkRoute: '/outgoing-requests',
          });
        } else if (action === 'Suggest Quantity') {
          if (!suggestedQtyInput || suggestedQtyInput <= 0) {
            throw new Error('Please enter a valid suggested quantity.');
          }
          newStatus = 'Under Review';
          suggestedQty = suggestedQtyInput;
          history.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: 'Suggested Alternative Quantity',
            note: `Suggested ${suggestedQtyInput} ${record.medicine_unit}. ${note}`.trim(),
          });
          createNotification({
            targetHospitalId: record.requester_hospital_id,
            title: `Quantity Counter-Offer (${reqId})`,
            description: `${record.supplier_name} suggested ${suggestedQtyInput} ${record.medicine_unit} of ${record.medicine_name}. ${note}`,
            category: 'Request',
            relatedHospitalName: record.supplier_name,
            relatedId: reqId,
            linkRoute: '/outgoing-requests',
          });
        } else if (action === 'Mark Under Review') {
          newStatus = 'Under Review';
          history.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: 'Marked Under Review',
            note: note || 'Pharmacy team checking stock allocation.',
          });
        } else if (action === 'Cancel') {
          newStatus = 'Cancelled';
          history.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: 'Cancelled',
            note: note || 'Cancelled by requesting hospital.',
          });
          createNotification({
            targetHospitalId: record.supplier_hospital_id,
            title: `Request Cancelled (${reqId})`,
            description: `${record.requester_name} cancelled the request for ${record.medicine_name}.`,
            category: 'Request',
            relatedHospitalName: record.requester_name,
            relatedId: reqId,
            linkRoute: '/incoming-requests',
          });
        }

        db.prepare(
          `UPDATE medicine_requests
           SET status = ?, approved_quantity = ?, suggested_quantity = ?, supplier_note = ?, action_history_json = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          newStatus,
          approvedQty,
          suggestedQty,
          note || record.supplier_note,
          JSON.stringify(history),
          now,
          reqId
        );

        createNotification({
          targetRole: 'admin',
          title: `Request ${newStatus} (${reqId})`,
          description: `${record.supplier_name} marked ${record.requester_name}'s request for ${record.medicine_name} as ${newStatus}.`,
          category: 'Request',
          relatedHospitalName: record.supplier_name,
          relatedId: reqId,
          linkRoute: '/requests',
        });

        logActivity(
          user,
          `Request ${newStatus}`,
          'Request',
          reqId,
          `${record.medicine_name} (${record.requester_name} ← ${record.supplier_name}) updated to ${newStatus}.`
        );
      });

      tx();
      invalidateAiCache();
      broadcastEvent('request_updated', { requestId: reqId, status: newStatus, transferId: createdTransferId });
      res.json({ ok: true, status: newStatus, transferId: createdTransferId });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Unable to process request action.' });
    }
  });

  // --- Transfers & City Map ---
  router.get('/transfers', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'reviewer') {
      res.status(403).json({ error: 'Compliance reviewers do not have access to medicine transfers.' });
      return;
    }
    if (user.role === 'admin' && !hasAdminPermission(user, 'manage_transfers') && !hasAdminPermission(user, 'view_maps')) {
      res.status(403).json({ error: 'Missing permission to view transfers.' });
      return;
    }

    const scope = String(req.query.scope || 'all');
    const baseQuery = `
      SELECT t.*,
             sh.name as sender_hospital_name, sh.latitude as sender_lat, sh.longitude as sender_lng,
             rh.name as receiver_hospital_name, rh.latitude as receiver_lat, rh.longitude as receiver_lng,
             m.name as medicine_name, m.unit as medicine_unit
      FROM transfers t
      JOIN hospitals sh ON sh.id = t.sender_hospital_id
      JOIN hospitals rh ON rh.id = t.receiver_hospital_id
      JOIN medicines m ON m.id = t.medicine_id
    `;

    let rows: any[];
    if (scope === 'mine' && user.hospital_id) {
      rows = db
        .prepare(`${baseQuery} WHERE t.sender_hospital_id = ? OR t.receiver_hospital_id = ? ORDER BY t.updated_at DESC`)
        .all(user.hospital_id, user.hospital_id) as any[];
    } else {
      rows = db.prepare(`${baseQuery} ORDER BY t.updated_at DESC`).all() as any[];
    }

    res.json({
      transfers: rows.map((t) => ({
        ...t,
        inventory_settled: Boolean(t.inventory_settled),
        timeline: safeJsonParse(t.timeline_json, []),
      })),
    });
  });

  router.patch('/transfers/:id/status', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const transferId = req.params.id;
    const nextStatus = String(req.body?.status || '').trim();
    const note = String(req.body?.note || '').trim();

    const allowedStatuses = [
      'Preparing',
      'Ready for Dispatch',
      'Dispatched',
      'In Transit',
      'Delivered',
      'Cancelled',
    ];
    if (!allowedStatuses.includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid transfer status.' });
      return;
    }

    try {
      const tx = db.transaction(() => {
        const t = db
          .prepare(
            `SELECT t.*, sh.name as sender_name, rh.name as receiver_name, m.name as medicine_name, m.category as medicine_category, m.unit as medicine_unit
             FROM transfers t
             JOIN hospitals sh ON sh.id = t.sender_hospital_id
             JOIN hospitals rh ON rh.id = t.receiver_hospital_id
             JOIN medicines m ON m.id = t.medicine_id
             WHERE t.id = ?`
          )
          .get(transferId) as any;

        if (!t) throw new Error('Transfer record not found.');
        if (['Delivered', 'Cancelled', 'Rejected'].includes(t.status)) {
          throw new Error(`Transfer is already finalized (${t.status}) and cannot be modified.`);
        }

        const isSender = (user.role === 'hospital' || user.role === 'pharmacist') && user.hospital_id === t.sender_hospital_id;
        const isReceiver = (user.role === 'hospital' || user.role === 'pharmacist') && user.hospital_id === t.receiver_hospital_id;
        const isAdminManage = user.role === 'admin' && hasAdminPermission(user, 'manage_transfers');

        if (nextStatus === 'Delivered') {
          if (!isReceiver && !isAdminManage) {
            throw new Error('Only the receiving hospital or its pharmacist can confirm medicine delivery.');
          }
          if (t.inventory_settled) {
            throw new Error('Inventory has already been settled for this transfer.');
          }

          const now = new Date().toISOString();
          const today = now.slice(0, 10);
          if (t.expiry_date <= today) {
            throw new Error('Cannot complete delivery of an expired medicine batch.');
          }

          // Atomic Sender Deduction
          const srcInv = db.prepare('SELECT * FROM inventory WHERE id = ?').get(t.source_inventory_id) as any;
          if (!srcInv || srcInv.available_quantity < t.quantity) {
            throw new Error(
              `Sender inventory (${srcInv?.available_quantity ?? 0} ${t.medicine_unit}) is insufficient to settle transfer of ${t.quantity} ${t.medicine_unit}.`
            );
          }
          const senderPrev = Number(srcInv.available_quantity);
          const senderNext = senderPrev - Number(t.quantity);

          db.prepare('UPDATE inventory SET available_quantity = ?, last_updated_at = ?, last_updated_by = ? WHERE id = ?').run(
            senderNext,
            now,
            user.full_name,
            srcInv.id
          );

          db.prepare(
            `INSERT INTO stock_transactions (
              id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
              batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
              expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
              related_request_id, related_transfer_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Medicine Dispatched', ?, NULL, ?, ?, ?, ?, ?)`
          ).run(
            generateId('TXN'),
            t.sender_hospital_id,
            srcInv.id,
            t.medicine_id,
            t.medicine_name,
            t.medicine_category,
            t.batch_number,
            t.manufacturer,
            senderPrev,
            senderNext,
            -Number(t.quantity),
            t.expiry_date,
            `Completed transfer ${t.id} to ${t.receiver_name}`,
            user.id,
            user.full_name,
            t.request_id,
            t.id,
            now
          );

          // Atomic Receiver Addition
          const existingRecv = db
            .prepare('SELECT * FROM inventory WHERE hospital_id = ? AND medicine_id = ? AND batch_number = ?')
            .get(t.receiver_hospital_id, t.medicine_id, t.batch_number) as any;

          let recvInvId = '';
          let recvPrev = 0;
          let recvNext = Number(t.quantity);

          if (existingRecv) {
            recvInvId = existingRecv.id;
            recvPrev = Number(existingRecv.available_quantity);
            recvNext = recvPrev + Number(t.quantity);
            db.prepare('UPDATE inventory SET available_quantity = ?, last_updated_at = ?, last_updated_by = ? WHERE id = ?').run(
              recvNext,
              now,
              user.full_name,
              recvInvId
            );
          } else {
            // Check if receiver has another batch of same medicine to mirror min_required
            const anyRecv = db
              .prepare('SELECT minimum_required, avg_daily_consumption, lead_time_days FROM inventory WHERE hospital_id = ? AND medicine_id = ? LIMIT 1')
              .get(t.receiver_hospital_id, t.medicine_id) as any;

            recvInvId = generateId('INV');
            db.prepare(
              `INSERT INTO inventory (
                id, hospital_id, medicine_id, batch_number, manufacturer,
                available_quantity, minimum_required, avg_daily_consumption, lead_time_days,
                expiry_date, last_updated_at, last_updated_by
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              recvInvId,
              t.receiver_hospital_id,
              t.medicine_id,
              t.batch_number,
              t.manufacturer,
              recvNext,
              anyRecv?.minimum_required || 50,
              anyRecv?.avg_daily_consumption || 8,
              anyRecv?.lead_time_days || 4,
              t.expiry_date,
              now,
              user.full_name
            );
          }

          db.prepare(
            `INSERT INTO stock_transactions (
              id, hospital_id, inventory_id, medicine_id, medicine_name, medicine_category,
              batch_number, manufacturer, previous_quantity, updated_quantity, quantity_difference,
              expiry_date, update_type, reason, supporting_doc, updated_by_id, updated_by_name,
              related_request_id, related_transfer_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Medicine Received', ?, NULL, ?, ?, ?, ?, ?)`
          ).run(
            generateId('TXN'),
            t.receiver_hospital_id,
            recvInvId,
            t.medicine_id,
            t.medicine_name,
            t.medicine_category,
            t.batch_number,
            t.manufacturer,
            recvPrev,
            recvNext,
            Number(t.quantity),
            t.expiry_date,
            `Confirmed receipt of transfer ${t.id} from ${t.sender_name}`,
            user.id,
            user.full_name,
            t.request_id,
            t.id,
            now
          );

          const timeline = safeJsonParse<any[]>(t.timeline_json, []);
          timeline.push({
            timestamp: now,
            actorName: user.full_name,
            actorRole: user.role,
            action: 'Delivered',
            note: note || `Delivery confirmed. Sender stock adjusted (${senderPrev} → ${senderNext}) and receiver stock adjusted (${recvPrev} → ${recvNext}).`,
          });

          db.prepare(
            `UPDATE transfers SET status = 'Delivered', inventory_settled = 1, timeline_json = ?, notes = COALESCE(?, notes), updated_at = ? WHERE id = ?`
          ).run(JSON.stringify(timeline), note || null, now, transferId);

          createNotification({
            targetHospitalId: t.sender_hospital_id,
            title: `Transfer Delivered (${t.id})`,
            description: `${t.receiver_name} confirmed receipt of ${t.quantity} ${t.medicine_unit} of ${t.medicine_name}. Your inventory decreased from ${senderPrev} to ${senderNext}.`,
            category: 'Transfer',
            relatedHospitalName: t.receiver_name,
            relatedId: t.id,
            linkRoute: '/transfers',
          });

          createNotification({
            targetHospitalId: t.receiver_hospital_id,
            title: `Inventory Credited (${t.id})`,
            description: `${t.quantity} ${t.medicine_unit} of ${t.medicine_name} (Batch ${t.batch_number}) added to your inventory.`,
            category: 'Transfer',
            relatedHospitalName: t.sender_name,
            relatedId: t.id,
            linkRoute: '/inventory',
          });

          logActivity(
            user,
            'Completed Medicine Transfer',
            'Transfer',
            t.id,
            `Delivered ${t.quantity} ${t.medicine_unit} of ${t.medicine_name} from ${t.sender_name} to ${t.receiver_name}.`
          );
          return;
        }

        // Non-delivery transitions
        if (nextStatus === 'Cancelled') {
          if (!isSender && !isReceiver && !isAdminManage) {
            throw new Error('Not authorized to cancel this transfer.');
          }
        } else {
          if (!isSender && !isAdminManage) {
            throw new Error('Only the sending hospital or its pharmacist can advance dispatch status.');
          }
        }

        const now = new Date().toISOString();
        const timeline = safeJsonParse<any[]>(t.timeline_json, []);
        timeline.push({
          timestamp: now,
          actorName: user.full_name,
          actorRole: user.role,
          action: nextStatus,
          note: note || `Transfer marked ${nextStatus}.`,
        });

        db.prepare(
          `UPDATE transfers SET status = ?, timeline_json = ?, notes = COALESCE(?, notes), responsible_pharmacist_id = ?, responsible_pharmacist_name = ?, updated_at = ? WHERE id = ?`
        ).run(
          nextStatus,
          JSON.stringify(timeline),
          note || null,
          user.role === 'pharmacist' ? user.id : t.responsible_pharmacist_id,
          user.role === 'pharmacist' ? user.full_name : t.responsible_pharmacist_name,
          now,
          transferId
        );

        createNotification({
          targetHospitalId: t.receiver_hospital_id,
          title: `Transfer ${nextStatus} (${t.id})`,
          description: `${t.sender_name} updated transfer of ${t.quantity} ${t.medicine_unit} of ${t.medicine_name} to ${nextStatus}.`,
          category: 'Transfer',
          relatedHospitalName: t.sender_name,
          relatedId: t.id,
          linkRoute: '/transfers',
        });

        logActivity(
          user,
          `Transfer ${nextStatus}`,
          'Transfer',
          t.id,
          `Marked transfer ${t.id} (${t.medicine_name}) as ${nextStatus}.`
        );
      });

      tx();
      captureDailyInventorySnapshots();
      invalidateAiCache();
      broadcastEvent('transfer_updated', { transferId, status: nextStatus });
      res.json({ ok: true, status: nextStatus });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Unable to update transfer status.' });
    }
  });

  // --- Notifications ---
  router.get('/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    let rows: any[];
    if (user.role === 'admin') {
      rows = db
        .prepare(
          `SELECT * FROM notifications
           WHERE user_id = ? OR target_role = 'admin'
           ORDER BY created_at DESC LIMIT 60`
        )
        .all(user.id) as any[];
    } else if (user.role === 'reviewer') {
      rows = db
        .prepare(
          `SELECT * FROM notifications
           WHERE user_id = ? OR target_role = 'reviewer'
           ORDER BY created_at DESC LIMIT 60`
        )
        .all(user.id) as any[];
    } else {
      rows = db
        .prepare(
          `SELECT * FROM notifications
           WHERE user_id = ? OR target_hospital_id = ? OR target_role = ?
           ORDER BY created_at DESC LIMIT 60`
        )
        .all(user.id, user.hospital_id, user.role) as any[];
    }

    res.json({
      notifications: rows.map((n) => ({ ...n, is_read: Boolean(n.is_read) })),
      unreadCount: rows.filter((n) => !n.is_read).length,
    });
  });

  router.patch('/notifications/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    let result: { changes: number };
    if (user.role === 'admin') {
      result = db
        .prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR target_role = 'admin')")
        .run(req.params.id, user.id);
    } else if (user.role === 'reviewer') {
      result = db
        .prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR target_role = 'reviewer')")
        .run(req.params.id, user.id);
    } else {
      result = db
        .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR target_hospital_id = ? OR target_role = ?)')
        .run(req.params.id, user.id, user.hospital_id, user.role);
    }
    if (!result.changes) {
      res.status(404).json({ error: 'Notification not found in your authorized scope.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'admin') {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? OR target_role = 'admin'").run(user.id);
    } else if (user.role === 'reviewer') {
      db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ? OR target_role = 'reviewer'").run(user.id);
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? OR target_hospital_id = ? OR target_role = ?').run(
        user.id,
        user.hospital_id,
        user.role
      );
    }
    res.json({ ok: true });
  });

  // --- Admin: Users, Pharmacists, Team Invitations, Activity Logs, Announcements ---
  router.get('/users', requireAuth, requireRoles('admin'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const roleFilter = typeof req.query.role === 'string' ? req.query.role : null;
    if (roleFilter === 'pharmacist' && !hasAdminPermission(user, 'manage_pharmacists')) {
      res.status(403).json({ error: 'Missing permission: manage_pharmacists' });
      return;
    }
    if (!roleFilter && !hasAdminPermission(user, 'manage_team') && !hasAdminPermission(user, 'view_hospitals')) {
      res.status(403).json({ error: 'Missing permission to view users.' });
      return;
    }

    const rows = (
      roleFilter
        ? db
            .prepare(
              `SELECT u.*, h.name as hospital_name FROM users u LEFT JOIN hospitals h ON h.id = u.hospital_id WHERE u.role = ? ORDER BY u.created_at DESC`
            )
            .all(roleFilter)
        : db
            .prepare(
              `SELECT u.*, h.name as hospital_name FROM users u LEFT JOIN hospitals h ON h.id = u.hospital_id ORDER BY u.created_at DESC`
            )
            .all()
    ) as any[];

    res.json({ users: rows.map(formatUserRow) });
  });

  router.post('/users/pharmacist', requireAuth, requireRoles('admin'), requireAdminPerm('manage_pharmacists'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.full_name || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const designation = String(req.body?.designation || 'Clinical Pharmacist').trim();
    const hospitalId = String(req.body?.hospital_id || '').trim();
    const password = String(req.body?.password || '');

    if (!email || !isValidEmail(email) || !fullName || !hospitalId || password.length < 8) {
      res.status(400).json({ error: 'Valid email, full name, hospital, and password (min 8 chars) are required.' });
      return;
    }
    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (exists) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }
    const hospital = db.prepare('SELECT id, name FROM hospitals WHERE id = ?').get(hospitalId) as any;
    if (!hospital) {
      res.status(404).json({ error: 'Selected hospital not found.' });
      return;
    }

    const newId = generateId('USR-PHM');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, email, password_hash, full_name, phone, designation, role, is_primary_admin, hospital_id, status, avatar_url, permissions_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pharmacist', 0, ?, 'Active', NULL, '[]', ?)`
    ).run(newId, email, hashPassword(password), fullName, phone, designation, hospitalId, now);

    logActivity(user, 'Added Pharmacist', 'User', newId, `Assigned ${fullName} to ${hospital.name}.`);
    broadcastEvent('users_updated', { userId: newId });
    res.status(201).json({ ok: true, id: newId });
  });

  router.patch('/users/:id/status', requireAuth, requireRoles('admin'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!hasAdminPermission(user, 'manage_team') && !hasAdminPermission(user, 'manage_pharmacists')) {
      res.status(403).json({ error: 'Missing permission to modify user status.' });
      return;
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as any;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.is_primary_admin) {
      res.status(403).json({ error: 'The primary administrator account cannot be suspended or deactivated.' });
      return;
    }
    const status = String(req.body?.status || '');
    if (!['Active', 'Suspended', 'Inactive'].includes(status)) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }

    db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, target.id);
    if (status !== 'Active') {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    }
    logActivity(user, `Updated User Status (${status})`, 'User', target.id, `${target.full_name} set to ${status}.`);
    broadcastEvent('users_updated', { userId: target.id });
    res.json({ ok: true });
  });

  // --- Admin Team Management & Granular Permissions ---
  router.get('/team', requireAuth, requireRoles('admin'), requireAdminPerm('manage_team'), (_req: AuthedRequest, res: Response) => {
    const admins = (
      db.prepare("SELECT u.*, h.name as hospital_name FROM users u LEFT JOIN hospitals h ON h.id = u.hospital_id WHERE u.role = 'admin' ORDER BY u.is_primary_admin DESC, u.created_at DESC").all() as any[]
    ).map(formatUserRow);

    const invitations = (db.prepare('SELECT * FROM invitations ORDER BY created_at DESC').all() as any[]).map((inv) => {
      const { temp_password_hint: _omitted, ...safeInv } = inv;
      return {
        ...safeInv,
        temp_password_hint: null,
        permissions: safeJsonParse<AdminPermission[]>(inv.permissions_json, []),
      };
    });

    res.json({ members: admins, invitations });
  });

  router.post('/team/invite', requireAuth, requireRoles('admin'), requireAdminPerm('manage_team'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const fullName = String(req.body?.full_name || '').trim();
    const designation = String(req.body?.designation || '').trim();
    const role: UserRole = req.body?.role === 'reviewer' ? 'reviewer' : 'admin';
    const permissions = sanitizeAdminPermissions(req.body?.permissions, ['dashboard_access']);
    const tempPassword = String(req.body?.password || '').trim();

    if (!email || !isValidEmail(email) || !fullName || !designation || tempPassword.length < 8) {
      res.status(400).json({ error: 'Valid email, full name, designation, and initial password (min 8 chars) are required.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (exists) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const inviteId = generateId('INVIT');
    const newUserId = generateId(role === 'admin' ? 'USR-ADM' : 'USR-REV');
    const now = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, full_name, phone, designation, role,
          is_primary_admin, hospital_id, status, avatar_url, permissions_json, created_at
        ) VALUES (?, ?, ?, ?, '', ?, ?, 0, NULL, 'Active', NULL, ?, ?)`
      ).run(newUserId, email, hashPassword(tempPassword), fullName, designation, role, JSON.stringify(permissions), now);

      db.prepare(
        `INSERT INTO invitations (
          id, email, full_name, designation, role, permissions_json, status,
          invited_by_id, invited_by_name, user_id, temp_password_hint, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Accepted', ?, ?, ?, ?, ?)`
      ).run(
        inviteId,
        email,
        fullName,
        designation,
        role,
        JSON.stringify(permissions),
        user.id,
        user.full_name,
        newUserId,
        null,
        now
      );

      createNotification({
        targetRole: 'admin',
        title: `Colleague Invited: ${fullName}`,
        description: `${user.full_name} invited ${fullName} (${designation}) with ${permissions.length} permission(s).`,
        category: 'Team',
        relatedId: inviteId,
        linkRoute: '/team',
      });

      logActivity(
        user,
        'Invited Team Member',
        'Team',
        newUserId,
        `Invited ${fullName} (${email}) as ${role} with permissions: ${permissions.join(', ')}.`
      );
    });

    tx();
    broadcastEvent('team_updated', { userId: newUserId });
    res.status(201).json({ ok: true, id: inviteId, userId: newUserId, email });
  });

  router.patch('/team/:userId', requireAuth, requireRoles('admin'), requireAdminPerm('manage_team'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const targetId = req.params.userId;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
    if (!target) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }
    if (target.is_primary_admin) {
      res.status(403).json({ error: 'The primary administrator retains full control and cannot be restricted.' });
      return;
    }

    const permissions = Array.isArray(req.body?.permissions)
      ? sanitizeAdminPermissions(req.body.permissions, [])
      : safeJsonParse<AdminPermission[]>(target.permissions_json, []);
    const status = ['Active', 'Suspended', 'Inactive'].includes(req.body?.status) ? req.body.status : target.status;
    const designation = req.body?.designation ? String(req.body.designation).trim() : target.designation;

    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET permissions_json = ?, status = ?, designation = ? WHERE id = ?').run(
        JSON.stringify(permissions),
        status,
        designation,
        targetId
      );
      db.prepare('UPDATE invitations SET permissions_json = ?, status = ? WHERE user_id = ?').run(
        JSON.stringify(permissions),
        status === 'Active' ? 'Accepted' : 'Disabled',
        targetId
      );
      if (status !== 'Active') {
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
      }
      logActivity(
        user,
        'Updated Team Permissions',
        'Team',
        targetId,
        `Updated ${target.full_name}: status=${status}, permissions=[${permissions.join(', ')}].`
      );
    });

    tx();
    broadcastEvent('team_updated', { userId: targetId });
    res.json({ ok: true });
  });

  router.delete('/team/:userId', requireAuth, requireRoles('admin'), requireAdminPerm('manage_team'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const targetId = req.params.userId;
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
    if (!target) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }
    if (target.is_primary_admin) {
      res.status(403).json({ error: 'Cannot remove the primary administrator.' });
      return;
    }

    const tx = db.transaction(() => {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
      db.prepare("UPDATE invitations SET status = 'Revoked' WHERE user_id = ?").run(targetId);
      db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
      logActivity(user, 'Removed Team Member', 'Team', targetId, `Removed team member ${target.full_name} (${target.email}).`);
    });

    tx();
    broadcastEvent('team_updated', { userId: targetId });
    res.json({ ok: true });
  });

  // --- Activity Logs & Announcements ---
  router.get('/activity-logs', requireAuth, requireRoles('admin'), requireAdminPerm('view_activity_logs'), (_req: AuthedRequest, res: Response) => {
    const logs = db
      .prepare(
        `SELECT a.*, h.name as hospital_name
         FROM activity_logs a
         LEFT JOIN hospitals h ON h.id = a.hospital_id
         ORDER BY a.created_at DESC LIMIT 120`
      )
      .all();
    res.json({ logs });
  });

  router.get('/announcements', requireAuth, (_req: AuthedRequest, res: Response) => {
    const announcements = db.prepare('SELECT * FROM announcements ORDER BY created_at DESC LIMIT 20').all();
    res.json({ announcements });
  });

  router.post('/announcements', requireAuth, requireRoles('admin'), requireAdminPerm('manage_announcements'), (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const title = String(req.body?.title || '').trim();
    const message = String(req.body?.message || '').trim();
    const severity = ['Info', 'Advisory', 'Urgent'].includes(req.body?.severity) ? req.body.severity : 'Info';
    if (!title || !message) {
      res.status(400).json({ error: 'Announcement title and message are required.' });
      return;
    }
    const id = generateId('ANN');
    db.prepare('INSERT INTO announcements (id, title, message, severity, created_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      title,
      message,
      severity,
      user.full_name,
      new Date().toISOString()
    );
    logActivity(user, 'Published Announcement', 'Announcement', id, `${severity}: ${title}`);
    broadcastEvent('announcement_created', { id });
    res.status(201).json({ ok: true, id });
  });

  // --- Reports & Stockout Predictions ---
  router.get('/reports', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role === 'reviewer') {
      res.status(403).json({ error: 'Compliance reviewers do not have access to operational inventory reports.' });
      return;
    }
    if (user.role === 'admin' && !hasAdminPermission(user, 'view_reports')) {
      res.status(403).json({ error: 'Missing permission: view_reports' });
      return;
    }

    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const cutoff = new Date(Date.now() - days * 86400 * 1000).toISOString();
    const scopedHospitalId = user.role === 'hospital' || user.role === 'pharmacist' ? user.hospital_id : null;

    const allInv = getAllEnrichedInventory(scopedHospitalId).filter(
      (i) => !scopedHospitalId || i.hospital_id === scopedHospitalId
    );

    const txns = (
      scopedHospitalId
        ? db.prepare('SELECT * FROM stock_transactions WHERE hospital_id = ? AND created_at >= ? ORDER BY created_at ASC').all(scopedHospitalId, cutoff)
        : db.prepare('SELECT * FROM stock_transactions WHERE created_at >= ? ORDER BY created_at ASC').all(cutoff)
    ) as any[];

    const requests = (
      scopedHospitalId
        ? db
            .prepare(
              'SELECT * FROM medicine_requests WHERE (requester_hospital_id = ? OR supplier_hospital_id = ?) AND created_at >= ?'
            )
            .all(scopedHospitalId, scopedHospitalId, cutoff)
        : db.prepare('SELECT * FROM medicine_requests WHERE created_at >= ?').all(cutoff)
    ) as any[];

    const transfers = (
      scopedHospitalId
        ? db
            .prepare('SELECT * FROM transfers WHERE (sender_hospital_id = ? OR receiver_hospital_id = ?) AND created_at >= ?')
            .all(scopedHospitalId, scopedHospitalId, cutoff)
        : db.prepare('SELECT * FROM transfers WHERE created_at >= ?').all(cutoff)
    ) as any[];

    // Aggregate status distribution
    const statusBreakdown = ['Surplus', 'Adequate', 'Low Stock', 'Critical', 'Expired'].map((s) => ({
      name: s,
      count: allInv.filter((i) => i.stock_status === s).length,
    }));

    // Stock addition vs reduction trend by date
    const trendMap = new Map<string, { date: string; added: number; reduced: number }>();
    for (const t of txns) {
      const d = t.created_at.slice(0, 10);
      const curr = trendMap.get(d) || { date: d, added: 0, reduced: 0 };
      if (t.quantity_difference >= 0) curr.added += t.quantity_difference;
      else curr.reduced += Math.abs(t.quantity_difference);
      trendMap.set(d, curr);
    }

    const requestSummary = {
      total: requests.length,
      pending: requests.filter((r) => ['Pending', 'Under Review'].includes(r.status)).length,
      accepted: requests.filter((r) => ['Accepted', 'Partially Accepted'].includes(r.status)).length,
      rejected: requests.filter((r) => r.status === 'Rejected').length,
      cancelled: requests.filter((r) => r.status === 'Cancelled').length,
    };

    const transferSummary = {
      total: transfers.length,
      active: transfers.filter((t) => !['Delivered', 'Cancelled', 'Rejected'].includes(t.status)).length,
      delivered: transfers.filter((t) => t.status === 'Delivered').length,
      totalUnitsMoved: transfers
        .filter((t) => t.status === 'Delivered')
        .reduce((sum, t) => sum + Number(t.quantity), 0),
    };

    const hospitals = db.prepare("SELECT id, name, city FROM hospitals WHERE verification_status = 'Verified'").all() as any[];
    const hospitalParticipation = hospitals.map((h) => ({
      hospital_name: h.name,
      sentTransfers: transfers.filter((t) => t.sender_hospital_id === h.id).length,
      receivedTransfers: transfers.filter((t) => t.receiver_hospital_id === h.id).length,
      unitsShared: transfers
        .filter((t) => t.sender_hospital_id === h.id && t.status === 'Delivered')
        .reduce((s, t) => s + Number(t.quantity), 0),
    }));

    const riskOverview = ['Critical Risk', 'High Risk', 'Medium Risk', 'Low Risk'].map((r) => ({
      risk: r,
      count: allInv.filter((i) => i.risk_level === r).length,
    }));

    const recommendations = computeRecommendations(scopedHospitalId);

    res.json({
      canExport: user.role !== 'admin' || hasAdminPermission(user, 'export_reports'),
      inventoryOverview: {
        totalBatches: allInv.length,
        totalUnits: allInv.reduce((s, i) => s + i.available_quantity, 0),
        lowStockCount: allInv.filter((i) => i.stock_status === 'Low Stock' || i.stock_status === 'Critical').length,
        nearExpiryCount: allInv.filter((i) => i.is_near_expiry || i.is_expired).length,
        surplusCount: allInv.filter((i) => i.stock_status === 'Surplus').length,
      },
      statusBreakdown,
      stockTrend: Array.from(trendMap.values()),
      requestSummary,
      transferSummary,
      hospitalParticipation,
      riskOverview,
      lowStockItems: allInv.filter((i) => i.stock_status === 'Low Stock' || i.stock_status === 'Critical'),
      nearExpiryItems: allInv.filter((i) => i.is_near_expiry || i.is_expired),
      recommendations,
    });
  });

  // --- Production Session Revocation (Administrator Only) ---
  router.get('/admin/sessions/summary', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role !== 'admin' || (!user.is_primary_admin && !hasAdminPermission(user, 'manage_team'))) {
      res.status(403).json({ error: 'Only an authorized Administrator can inspect active session counts.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const activeStats = db
      .prepare(
        `SELECT COUNT(*) as activeSessionCount, COUNT(DISTINCT user_id) as affectedUserCount
         FROM sessions
         WHERE expires_at > ?`
      )
      .get(nowIso) as { activeSessionCount: number; affectedUserCount: number };

    const totalStats = db.prepare('SELECT COUNT(*) as totalStoredSessions FROM sessions').get() as {
      totalStoredSessions: number;
    };

    res.json({
      activeSessionCount: Number(activeStats?.activeSessionCount || 0),
      affectedUserCount: Number(activeStats?.affectedUserCount || 0),
      totalStoredSessions: Number(totalStats?.totalStoredSessions || 0),
    });
  });

  router.post('/admin/sessions/revoke-all', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (user.role !== 'admin' || (!user.is_primary_admin && !hasAdminPermission(user, 'manage_team'))) {
      res.status(403).json({ error: 'Only an authorized Administrator can revoke all active sessions.' });
      return;
    }

    const confirmed = req.body?.confirm === true;
    const confirmationText = String(req.body?.confirmation_text || '').trim().toUpperCase();
    if (!confirmed || confirmationText !== 'REVOKE ALL SESSIONS') {
      res.status(400).json({
        error: 'Explicit confirmation is required. Send confirm: true and confirmation_text: "REVOKE ALL SESSIONS".',
      });
      return;
    }

    const nowIso = new Date().toISOString();

    const revokeTx = db.transaction(() => {
      const activeStats = db
        .prepare(
          `SELECT COUNT(*) as activeCount, COUNT(DISTINCT user_id) as userCount
           FROM sessions
           WHERE expires_at > ?`
        )
        .get(nowIso) as { activeCount: number; userCount: number };

      const deleteResult = db.prepare('DELETE FROM sessions').run();
      const revokedCount = Number(deleteResult.changes || 0);
      const activeCount = Number(activeStats?.activeCount || 0);
      const userCount = Number(activeStats?.userCount || 0);

      // Record auditable security event without logging any session tokens or credentials
      logActivity(
        user,
        'Revoked All Active Sessions',
        'Security',
        null,
        `Administrator invalidated ${revokedCount} stored session record(s) (${activeCount} active across ${userCount} user account(s)). All users must sign in again.`
      );

      return { revokedCount, activeCount, userCount };
    });

    const summary = revokeTx();
    closeAllSseSessions();

    res.json({
      ok: true,
      revokedSessionsCount: summary.revokedCount,
      activeSessionsRevoked: summary.activeCount,
      affectedUsersCount: summary.userCount,
      requiresFreshLogin: true,
      message: 'All active sessions have been revoked. Please sign in again.',
    });
  });

  return router;
}

const VALID_ADMIN_PERMISSIONS = new Set<AdminPermission>([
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
]);

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function sanitizeDocumentFileName(raw: unknown): string | null {
  const input = String(raw || 'Registration_Certificate.pdf').trim();
  if (!input || input.length > 180) return null;
  if (input.includes('..') || input.includes('/') || input.includes('\\') || input.includes('\0')) {
    return null;
  }
  const allowedExt = /\.(pdf|png|jpe?g|webp)$/i;
  if (!allowedExt.test(input)) return null;
  return input.replace(/[^a-zA-Z0-9._\-\s()]/g, '_');
}

function sanitizeAdminPermissions(raw: unknown, fallback: AdminPermission[]): AdminPermission[] {
  if (!Array.isArray(raw)) return fallback;
  const filtered = raw
    .map((p) => String(p) as AdminPermission)
    .filter((p) => VALID_ADMIN_PERMISSIONS.has(p));
  return Array.from(new Set(filtered));
}

function bodyStrOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}
