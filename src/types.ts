export type UserRole = 'admin' | 'reviewer' | 'hospital' | 'pharmacist';

export type AdminPermission =
  | 'dashboard_access'
  | 'view_hospitals'
  | 'edit_hospitals'
  | 'manage_pharmacists'
  | 'view_inventory'
  | 'edit_inventory'
  | 'view_requests'
  | 'manage_transfers'
  | 'view_maps'
  | 'view_reports'
  | 'export_reports'
  | 'manage_announcements'
  | 'view_activity_logs'
  | 'manage_team';

export const ALL_ADMIN_PERMISSIONS: { key: AdminPermission; label: string; group: string }[] = [
  { key: 'dashboard_access', label: 'Dashboard Access', group: 'Core' },
  { key: 'view_hospitals', label: 'View Hospitals', group: 'Network' },
  { key: 'edit_hospitals', label: 'Edit Hospital Information', group: 'Network' },
  { key: 'manage_pharmacists', label: 'Manage Pharmacists', group: 'Network' },
  { key: 'view_inventory', label: 'View Inventory', group: 'Operations' },
  { key: 'edit_inventory', label: 'Edit Inventory', group: 'Operations' },
  { key: 'view_requests', label: 'View Medicine Requests', group: 'Operations' },
  { key: 'manage_transfers', label: 'Manage Transfers', group: 'Operations' },
  { key: 'view_maps', label: 'View City Map', group: 'Operations' },
  { key: 'view_reports', label: 'View Reports', group: 'Insights' },
  { key: 'export_reports', label: 'Export Reports', group: 'Insights' },
  { key: 'manage_announcements', label: 'Manage Announcements', group: 'Administration' },
  { key: 'view_activity_logs', label: 'View Activity Logs', group: 'Administration' },
  { key: 'manage_team', label: 'Manage Team Members', group: 'Administration' },
];

export interface NotificationPrefs {
  requests: boolean;
  transfers: boolean;
  lowStock: boolean;
  expiry: boolean;
  verifications: boolean;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  designation: string;
  role: UserRole;
  is_primary_admin: boolean;
  hospital_id: string | null;
  hospital_name?: string | null;
  status: 'Active' | 'Suspended' | 'Inactive' | 'Invited';
  avatar_url: string | null;
  permissions: AdminPermission[];
  notification_prefs: NotificationPrefs;
  created_at: string;
}

export type VerificationStatus =
  | 'Pending'
  | 'Under Review'
  | 'Verified'
  | 'Rejected'
  | 'Additional Docs Required';

export interface HospitalDocumentPage {
  pageNumber: number;
  title: string;
  imageUrl?: string;
  lines: string[];
  stampText?: string;
}

export interface HospitalDocument {
  id: string;
  hospital_id: string;
  doc_type: string;
  file_name: string;
  mime_type: string;
  pages: HospitalDocumentPage[];
  uploaded_at: string;
  status: 'Submitted' | 'Verified' | 'Flagged' | 'Missing';
  reviewer_note: string | null;
}

export interface HospitalReview {
  id: string;
  hospital_id: string;
  reviewer_id: string;
  reviewer_name: string;
  action: string;
  comments: string;
  missing_docs: string[];
  mismatches: string[];
  created_at: string;
}

export interface Hospital {
  id: string;
  name: string;
  logo_url: string | null;
  registration_number: string;
  hfr_id: string | null;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  latitude: number;
  longitude: number;
  beds: number;
  facilities: string[];
  verification_status: VerificationStatus;
  account_status: 'Active' | 'Suspended' | 'Deactivated';
  created_at: string;
  updated_at: string;
  documents?: HospitalDocument[];
  reviews?: HospitalReview[];
  stats?: {
    totalMedicines: number;
    totalUnits: number;
    lowStockCount: number;
    criticalStockCount: number;
    surplusCount: number;
    nearExpiryCount: number;
    activeRequestsCount: number;
    activeTransfersCount: number;
  };
}

export interface Medicine {
  id: string;
  name: string;
  generic_name: string;
  category: string;
  dosage_form: string;
  strength: string;
  unit: string;
  is_essential: boolean;
}

export type StockStatus = 'Surplus' | 'Adequate' | 'Low Stock' | 'Critical' | 'Expired';

export interface InventoryItem {
  id: string;
  hospital_id: string;
  hospital_name: string;
  hospital_city: string;
  hospital_verification_status: VerificationStatus;
  hospital_phone?: string;
  hospital_contact?: string;
  hospital_lat?: number;
  hospital_lng?: number;
  medicine_id: string;
  medicine_name: string;
  generic_name: string;
  category: string;
  dosage_form: string;
  strength: string;
  unit: string;
  batch_number: string;
  manufacturer: string;
  available_quantity: number;
  minimum_required: number;
  avg_daily_consumption: number;
  lead_time_days: number;
  expiry_date: string;
  last_updated_at: string;
  last_updated_by: string | null;
  // Computed fields from backend
  stock_status: StockStatus;
  surplus_quantity: number;
  days_to_expiry: number;
  is_near_expiry: boolean;
  is_expired: boolean;
  days_until_stockout: number;
  risk_level: 'Low Risk' | 'Medium Risk' | 'High Risk' | 'Critical Risk';
  distance_km?: number;
}

export type StockUpdateType =
  | 'Stock Added'
  | 'Stock Reduced'
  | 'Inventory Correction'
  | 'Medicine Received'
  | 'Medicine Dispatched'
  | 'Medicine Expired'
  | 'Damaged Stock';

export interface StockTransaction {
  id: string;
  hospital_id: string;
  hospital_name?: string;
  inventory_id: string | null;
  medicine_id: string;
  medicine_name: string;
  medicine_category: string;
  batch_number: string;
  manufacturer: string;
  previous_quantity: number;
  updated_quantity: number;
  quantity_difference: number;
  expiry_date: string;
  update_type: StockUpdateType;
  reason: string;
  supporting_doc: string | null;
  updated_by_id: string;
  updated_by_name: string;
  related_request_id: string | null;
  related_transfer_id: string | null;
  created_at: string;
}

export type RequestStatus =
  | 'Pending'
  | 'Under Review'
  | 'Accepted'
  | 'Partially Accepted'
  | 'Rejected'
  | 'Cancelled';

export interface ActionHistoryItem {
  timestamp: string;
  actorName: string;
  actorRole: string;
  action: string;
  note?: string;
}

export interface MedicineRequest {
  id: string;
  requester_hospital_id: string;
  requester_hospital_name: string;
  requester_phone?: string;
  requester_contact?: string;
  supplier_hospital_id: string;
  supplier_hospital_name: string;
  supplier_phone?: string;
  supplier_contact?: string;
  medicine_id: string;
  medicine_name: string;
  medicine_category: string;
  medicine_unit: string;
  inventory_id: string | null;
  requested_quantity: number;
  approved_quantity: number | null;
  suggested_quantity: number | null;
  urgency: 'Routine' | 'High' | 'Critical';
  reason: string;
  status: RequestStatus;
  supplier_note: string | null;
  created_by_id: string;
  created_by_name: string;
  action_history: ActionHistoryItem[];
  transfer_id?: string | null;
  created_at: string;
  updated_at: string;
}

export type TransferStatus =
  | 'Pending'
  | 'Under Review'
  | 'Accepted'
  | 'Partially Accepted'
  | 'Rejected'
  | 'Preparing'
  | 'Ready for Dispatch'
  | 'Dispatched'
  | 'In Transit'
  | 'Delivered'
  | 'Cancelled';

export interface Transfer {
  id: string;
  request_id: string;
  sender_hospital_id: string;
  sender_hospital_name: string;
  sender_lat: number;
  sender_lng: number;
  receiver_hospital_id: string;
  receiver_hospital_name: string;
  receiver_lat: number;
  receiver_lng: number;
  medicine_id: string;
  medicine_name: string;
  medicine_unit: string;
  source_inventory_id: string;
  batch_number: string;
  manufacturer: string;
  expiry_date: string;
  quantity: number;
  status: TransferStatus;
  responsible_pharmacist_id: string | null;
  responsible_pharmacist_name: string | null;
  notes: string | null;
  inventory_settled: boolean;
  timeline: ActionHistoryItem[];
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string | null;
  target_role: UserRole | null;
  target_hospital_id: string | null;
  title: string;
  description: string;
  category: string;
  related_hospital_name: string | null;
  related_id: string | null;
  link_route: string | null;
  is_read: boolean;
  created_at: string;
}

export interface ActivityLog {
  id: string;
  actor_id: string;
  actor_name: string;
  actor_role: string;
  hospital_id: string | null;
  hospital_name?: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string;
  created_at: string;
}

export interface TeamInvitation {
  id: string;
  email: string;
  full_name: string;
  designation: string;
  role: UserRole;
  permissions: AdminPermission[];
  status: 'Pending' | 'Accepted' | 'Disabled' | 'Revoked';
  invited_by_id: string;
  invited_by_name: string;
  user_id: string | null;
  temp_password_hint: string | null;
  created_at: string;
}

export interface RedistributionRecommendation {
  medicine_id: string;
  medicine_name: string;
  category: string;
  unit: string;
  shortage_hospital_id: string;
  shortage_hospital_name: string;
  shortage_current_qty: number;
  shortage_min_qty: number;
  days_until_stockout: number;
  risk_level: 'Medium Risk' | 'High Risk' | 'Critical Risk';
  supplier_hospital_id: string;
  supplier_hospital_name: string;
  supplier_inventory_id: string;
  supplier_batch: string;
  supplier_available_qty: number;
  supplier_surplus_qty: number;
  supplier_expiry_date: string;
  supplier_days_to_expiry: number;
  recommended_transfer_qty: number;
  distance_km: number;
  rationale: string;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  severity: 'Info' | 'Advisory' | 'Urgent';
  created_by_name: string;
  created_at: string;
}
