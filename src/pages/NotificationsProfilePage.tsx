import React, { useEffect, useState } from 'react';
import { Bell, Building2, Camera, CheckCheck, Lock, LogOut, ShieldAlert, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';
import {
  Avatar,
  EmptyState,
  Modal,
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { Hospital } from '../types';

// ================= NOTIFICATION CENTER =================
export function NotificationsPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { notifications, unreadCount, markNotificationRead, markAllNotificationsRead } = useAuth();
  const [filter, setFilter] = useState('All');

  const categories = ['All', 'Request', 'Transfer', 'Stock', 'Verification', 'Team'];
  const filtered = notifications.filter((n) => filter === 'All' || n.category === filter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications Center"
        subtitle={`Role-specific alerts generated from real platform events (${unreadCount} unread).`}
        action={
          unreadCount > 0 ? (
            <button type="button" onClick={markAllNotificationsRead} className={softMintBtnClass}>
              <CheckCheck className="w-4 h-4" />
              Mark All as Read
            </button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setFilter(cat)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              filter === cat
                ? 'bg-[#EAF7F1] text-[#1E6B57] border-[#A8DCCB]'
                : 'bg-white text-[#718096] border-[#E7EDF2] hover:text-[#253449]'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <SurfaceCard padding="p-0">
        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState title="All Caught Up" description="No notifications in this category yet." />
          </div>
        ) : (
          <div className="divide-y divide-[#E7EDF2]">
            {filtered.map((n) => (
              <div
                key={n.id}
                className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-colors ${
                  !n.is_read ? 'bg-[#EAF7F1]/35' : 'bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#EDF5FC] text-[#1D557A] flex items-center justify-center shrink-0 mt-0.5">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#253449]">{n.title}</span>
                      <StatusTag status={n.category} />
                      {!n.is_read && <span className="text-[11px] font-semibold text-[#1E6B57]">Unread</span>}
                    </div>
                    <p className="text-xs text-[#4A5568]">{n.description}</p>
                    <div className="text-[11px] text-[#718096]">
                      {formatDateTime(n.created_at)}
                      {n.related_hospital_name ? ` · ${n.related_hospital_name}` : ''}
                      {n.related_id ? ` · Ref ${n.related_id}` : ''}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {n.link_route && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!n.is_read) markNotificationRead(n.id);
                        onNavigate(n.link_route!);
                      }}
                      className={secondaryBtnClass}
                    >
                      Open Screen
                    </button>
                  )}
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => markNotificationRead(n.id)}
                      className={softMintBtnClass}
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}

// ================= PROFILE PAGE (ALL 4 ROLES) =================
export function ProfilePage() {
  const { user, refreshUser, notify } = useAuth();
  const [form, setForm] = useState({
    full_name: user?.full_name || '',
    phone: user?.phone || '',
    designation: user?.designation || '',
  });
  const [saving, setSaving] = useState(false);

  // Hospital profile details (for Hospital role)
  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [hospForm, setHospForm] = useState({
    name: '',
    contact_person: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    postal_code: '',
    beds: '100',
    hfr_id: '',
    facilities: '',
  });
  const [hospSaving, setHospSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setForm({
        full_name: user.full_name,
        phone: user.phone || '',
        designation: user.designation || '',
      });
    }
    if (user?.hospital_id) {
      apiRequest<{ hospital: Hospital }>(`/hospitals/${user.hospital_id}`)
        .then((res) => {
          setHospital(res.hospital);
          setHospForm({
            name: res.hospital.name,
            contact_person: res.hospital.contact_person,
            phone: res.hospital.phone,
            address: res.hospital.address,
            city: res.hospital.city,
            state: res.hospital.state,
            postal_code: res.hospital.postal_code,
            beds: String(res.hospital.beds),
            hfr_id: res.hospital.hfr_id || '',
            facilities: res.hospital.facilities.join(', '),
          });
        })
        .catch(() => {});
    }
  }, [user?.id, user?.hospital_id]);

  if (!user) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/profile', { method: 'PATCH', body: form });
      await refreshUser();
      notify('Profile information updated.');
    } catch (err: any) {
      notify(err.message || 'Could not save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      notify('Please choose an image smaller than 1.5 MB.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        await apiRequest('/profile', { method: 'PATCH', body: { avatar_url: String(reader.result) } });
        await refreshUser();
        notify('Profile picture updated.');
      } catch (err: any) {
        notify(err.message || 'Could not update profile picture.', 'error');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveAvatar = async () => {
    try {
      await apiRequest('/profile', { method: 'PATCH', body: { avatar_url: null } });
      await refreshUser();
      notify('Profile picture removed.');
    } catch (err: any) {
      notify(err.message || 'Failed to remove picture.', 'error');
    }
  };

  const handleSaveHospital = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hospital) return;
    setHospSaving(true);
    try {
      await apiRequest(`/hospitals/${hospital.id}`, {
        method: 'PATCH',
        body: {
          ...hospForm,
          beds: Number(hospForm.beds) || hospital.beds,
          facilities: hospForm.facilities.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      await refreshUser();
      notify('Hospital facility profile updated.');
    } catch (err: any) {
      notify(err.message || 'Could not update hospital profile.', 'error');
    } finally {
      setHospSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="My Profile"
        subtitle="Manage your institutional identity, profile photo, and contact particulars."
      />

      <SurfaceCard className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#E7EDF2]">
          <div className="flex items-center gap-4">
            <Avatar name={user.full_name} url={user.avatar_url} size="lg" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-[#253449]">{user.full_name}</h2>
                <StatusTag status={user.status} />
              </div>
              <p className="text-xs text-[#718096] mt-0.5">
                {user.designation} · <span className="capitalize">{user.role}</span>
              </p>
              <p className="text-xs font-mono text-[#94A3B8] mt-1">
                ID: {user.id} · Joined {formatDateTime(user.created_at)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className={`${softMintBtnClass} cursor-pointer`}>
              <Camera className="w-4 h-4" />
              {user.avatar_url ? 'Replace Photo' : 'Upload Photo'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleAvatarUpload} />
            </label>
            {user.avatar_url && (
              <button
                type="button"
                onClick={handleRemoveAvatar}
                className="p-2 rounded-lg text-[#991B1B] bg-[#FCE5E5]/70 hover:bg-[#FCE5E5]"
                aria-label="Remove profile picture"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Full Name</label>
              <input
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Email Address</label>
              <input disabled value={user.email} className={`${inputClass} bg-[#F7F9FC] text-[#718096]`} />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Phone Number</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Designation</label>
              <input
                value={form.designation}
                onChange={(e) => setForm({ ...form, designation: e.target.value })}
                className={inputClass}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#253449] mb-1">Associated Hospital / Organization</label>
              <input
                disabled
                value={user.hospital_name || 'MedTrust Central Network Operations'}
                className={`${inputClass} bg-[#F7F9FC] text-[#718096]`}
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={saving} className={primaryBtnClass}>
              {saving ? 'Saving...' : 'Save Personal Details'}
            </button>
          </div>
        </form>
      </SurfaceCard>

      {/* Hospital Facility Profile Card (Editable by Hospital role, viewable by Pharmacist) */}
      {hospital && (
        <SurfaceCard className="space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#E7EDF2]">
            <div>
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#1E6B57]" />
                <h2 className="text-base font-bold text-[#253449]">Hospital Facility Profile & Registration</h2>
              </div>
              <p className="text-xs text-[#718096] mt-0.5">
                Registration Number: <span className="font-mono font-semibold text-[#253449]">{hospital.registration_number}</span>
              </p>
            </div>
            <StatusTag status={hospital.verification_status} />
          </div>

          <form onSubmit={handleSaveHospital} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Hospital Name</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.name}
                  onChange={(e) => setHospForm({ ...hospForm, name: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">HFR ID</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.hfr_id}
                  onChange={(e) => setHospForm({ ...hospForm, hfr_id: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Primary Contact Person</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.contact_person}
                  onChange={(e) => setHospForm({ ...hospForm, contact_person: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Hospital Phone</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.phone}
                  onChange={(e) => setHospForm({ ...hospForm, phone: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#253449] mb-1">Address</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.address}
                  onChange={(e) => setHospForm({ ...hospForm, address: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">City / State / Postal Code</label>
                <div className="grid grid-cols-3 gap-2">
                  <input disabled={user.role !== 'hospital'} value={hospForm.city} onChange={(e) => setHospForm({ ...hospForm, city: e.target.value })} className={inputClass} />
                  <input disabled={user.role !== 'hospital'} value={hospForm.state} onChange={(e) => setHospForm({ ...hospForm, state: e.target.value })} className={inputClass} />
                  <input disabled={user.role !== 'hospital'} value={hospForm.postal_code} onChange={(e) => setHospForm({ ...hospForm, postal_code: e.target.value })} className={inputClass} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Number of Beds</label>
                <input
                  type="number"
                  disabled={user.role !== 'hospital'}
                  value={hospForm.beds}
                  onChange={(e) => setHospForm({ ...hospForm, beds: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#253449] mb-1">Hospital Facilities (comma-separated)</label>
                <input
                  disabled={user.role !== 'hospital'}
                  value={hospForm.facilities}
                  onChange={(e) => setHospForm({ ...hospForm, facilities: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>

            {user.role === 'hospital' && (
              <div className="flex justify-end">
                <button type="submit" disabled={hospSaving} className={primaryBtnClass}>
                  {hospSaving ? 'Updating...' : 'Update Hospital Profile'}
                </button>
              </div>
            )}
          </form>
        </SurfaceCard>
      )}
    </div>
  );
}

// ================= SETTINGS PAGE =================
export function SettingsPage() {
  const { user, refreshUser, logout, clearSessionLocally, hasPermission, notify } = useAuth();
  const [pwdForm, setPwdForm] = useState({ current_password: '', new_password: '', confirm_password: '' });
  const [pwdSaving, setPwdSaving] = useState(false);

  const canRevokeAllSessions =
    user?.role === 'admin' && (user.is_primary_admin || hasPermission('manage_team'));

  const [sessionSummary, setSessionSummary] = useState<{
    activeSessionCount: number;
    affectedUserCount: number;
    totalStoredSessions: number;
  } | null>(null);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [revokeConfirmText, setRevokeConfirmText] = useState('');
  const [revokingAll, setRevokingAll] = useState(false);

  const [prefs, setPrefs] = useState(
    user?.notification_prefs || {
      requests: true,
      transfers: true,
      lowStock: true,
      expiry: true,
      verifications: true,
    }
  );
  const [prefsSaving, setPrefsSaving] = useState(false);

  useEffect(() => {
    if (!canRevokeAllSessions) return;
    apiRequest<{
      activeSessionCount: number;
      affectedUserCount: number;
      totalStoredSessions: number;
    }>('/admin/sessions/summary')
      .then(setSessionSummary)
      .catch(() => {
        // non-blocking summary load
      });
  }, [canRevokeAllSessions]);

  const handleRevokeAllSessions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (revokeConfirmText.trim().toUpperCase() !== 'REVOKE ALL SESSIONS') {
      notify('Type REVOKE ALL SESSIONS to confirm.', 'error');
      return;
    }
    setRevokingAll(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        revokedSessionsCount: number;
        affectedUsersCount: number;
      }>('/admin/sessions/revoke-all', {
        method: 'POST',
        body: {
          confirm: true,
          confirmation_text: revokeConfirmText.trim(),
        },
      });
      setRevokeModalOpen(false);
      setRevokeConfirmText('');
      clearSessionLocally(
        `Revoked ${res.revokedSessionsCount} session(s) across ${res.affectedUsersCount} user(s). Please sign in again.`
      );
    } catch (err: any) {
      notify(err.message || 'Could not revoke active sessions.', 'error');
    } finally {
      setRevokingAll(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdForm.new_password !== pwdForm.confirm_password) {
      notify('New passwords do not match.', 'error');
      return;
    }
    setPwdSaving(true);
    try {
      await apiRequest('/profile/change-password', {
        method: 'POST',
        body: { current_password: pwdForm.current_password, new_password: pwdForm.new_password },
      });
      notify('Password updated successfully.');
      setPwdForm({ current_password: '', new_password: '', confirm_password: '' });
    } catch (err: any) {
      notify(err.message || 'Password update failed.', 'error');
    } finally {
      setPwdSaving(false);
    }
  };

  const handleSavePrefs = async () => {
    setPrefsSaving(true);
    try {
      await apiRequest('/profile', { method: 'PATCH', body: { notification_prefs: prefs } });
      await refreshUser();
      notify('Notification preferences saved.');
    } catch (err: any) {
      notify(err.message || 'Could not save preferences.', 'error');
    } finally {
      setPrefsSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader title="Account Settings" subtitle="Manage account security, alert preferences, and active session." />

      <SurfaceCard className="space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#1E6B57]" />
          <h2 className="text-base font-semibold text-[#253449]">Change Password</h2>
        </div>
        <form onSubmit={handlePasswordChange} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[#253449] mb-1">Current Password *</label>
            <input
              type="password"
              required
              value={pwdForm.current_password}
              onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })}
              className={inputClass}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">New Password (min 8 chars) *</label>
              <input
                type="password"
                required
                minLength={8}
                value={pwdForm.new_password}
                onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#253449] mb-1">Confirm New Password *</label>
              <input
                type="password"
                required
                minLength={8}
                value={pwdForm.confirm_password}
                onChange={(e) => setPwdForm({ ...pwdForm, confirm_password: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex justify-end pt-1">
            <button type="submit" disabled={pwdSaving} className={primaryBtnClass}>
              {pwdSaving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </SurfaceCard>

      <SurfaceCard className="space-y-4">
        <h2 className="text-base font-semibold text-[#253449]">Notification Preferences</h2>
        <div className="space-y-2.5">
          {(
            [
              { key: 'requests', label: 'Medicine request submissions & responses' },
              { key: 'transfers', label: 'Transfer preparation, dispatch & delivery milestones' },
              { key: 'lowStock', label: 'Critical and low-stock threshold alerts' },
              { key: 'expiry', label: 'Near-expiry batch advisories (45-day window)' },
              { key: 'verifications', label: 'Hospital verification & document review updates' },
            ] as const
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between p-3 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2] cursor-pointer text-xs text-[#253449]"
            >
              <span>{item.label}</span>
              <input
                type="checkbox"
                checked={Boolean(prefs[item.key])}
                onChange={(e) => setPrefs({ ...prefs, [item.key]: e.target.checked })}
                className="rounded accent-[#1E6B57] w-4 h-4"
              />
            </label>
          ))}
        </div>
        <div className="flex justify-end">
          <button type="button" disabled={prefsSaving} onClick={handleSavePrefs} className={softMintBtnClass}>
            {prefsSaving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </SurfaceCard>

      {canRevokeAllSessions && (
        <SurfaceCard className="border-[#F5C2C2] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#991B1B]" />
                <h3 className="text-sm font-semibold text-[#253449]">
                  Administrator Global Session Revocation
                </h3>
              </div>
              <p className="text-xs text-[#718096] leading-relaxed">
                Immediately invalidate all active sign-in tokens across every MedTrust role (Administrators, Reviewers, Hospitals, and Pharmacists). All operational records, inventory, requests, transfers, logs, and AI data remain completely preserved.
              </p>
              {sessionSummary && (
                <p className="text-xs font-medium text-[#253449] pt-1 tabular-nums">
                  Currently active sessions:{' '}
                  <span className="font-bold text-[#991B1B]">{sessionSummary.activeSessionCount}</span> across{' '}
                  <span className="font-bold">{sessionSummary.affectedUserCount}</span> signed-in account(s).
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setRevokeConfirmText('');
                setRevokeModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-[#991B1B] text-white hover:bg-[#7F1D1D] transition-colors whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="w-4 h-4" />
              Revoke All Active Sessions
            </button>
          </div>
        </SurfaceCard>
      )}

      <SurfaceCard className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-[#253449]">Session Control</h3>
          <p className="text-xs text-[#718096]">Sign out of MedTrust on this browser immediately.</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-[#FCE5E5] text-[#991B1B] hover:bg-[#FAD2D2]"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </SurfaceCard>

      <Modal
        open={revokeModalOpen}
        onClose={() => {
          if (!revokingAll) setRevokeModalOpen(false);
        }}
        title="Confirm Global Session Revocation"
        subtitle="This security action invalidates every active session token and requires all users to sign in again."
      >
        <form onSubmit={handleRevokeAllSessions} className="space-y-4">
          <div className="rounded-xl bg-[#FCE5E5]/60 border border-[#F5C2C2] p-3.5 text-xs text-[#991B1B] space-y-1.5">
            <div className="font-semibold">What happens when you confirm:</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>Every active session token in the database is invalidated immediately (subsequent requests return HTTP 401).</li>
              <li>Your current Administrator session will also end and require a fresh sign-in.</li>
              <li>No hospitals, users, medicines, inventory, stock transactions, requests, transfers, notifications, activity logs, or AI records will be modified or deleted.</li>
            </ul>
          </div>

          <div>
            <label htmlFor="revoke-confirm-input" className="block text-xs font-semibold text-[#253449] mb-1.5">
              Type <span className="font-mono text-[#991B1B]">REVOKE ALL SESSIONS</span> to confirm
            </label>
            <input
              id="revoke-confirm-input"
              type="text"
              required
              autoComplete="off"
              value={revokeConfirmText}
              onChange={(e) => setRevokeConfirmText(e.target.value)}
              placeholder="REVOKE ALL SESSIONS"
              className={inputClass}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={revokingAll}
              onClick={() => setRevokeModalOpen(false)}
              className={secondaryBtnClass}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={revokingAll || revokeConfirmText.trim().toUpperCase() !== 'REVOKE ALL SESSIONS'}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-[#991B1B] text-white hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {revokingAll ? 'Revoking Sessions...' : 'Revoke All Active Sessions'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
