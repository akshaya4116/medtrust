import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Eye,
  Plus,
  Search,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';
import {
  Avatar,
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import {
  ALL_ADMIN_PERMISSIONS,
  type ActivityLog,
  type AdminPermission,
  type Hospital,
  type TeamInvitation,
  type User,
} from '../types';

export function AdminManagePage({
  section,
}: {
  section: 'hospitals' | 'pharmacists' | 'users' | 'team' | 'activity-logs';
}) {
  const { user, syncVersion, hasPermission, notify } = useAuth();
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Section data
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [teamMembers, setTeamMembers] = useState<User[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);

  // Hospital Detail Modal
  const [hospDetail, setHospDetail] = useState<any>(null);

  // Add Pharmacist Modal
  const [pharmaOpen, setPharmaOpen] = useState(false);
  const [pharmaForm, setPharmaForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    designation: 'Clinical Pharmacist',
    hospital_id: '',
    password: '',
  });
  const [pharmaSaving, setPharmaSaving] = useState(false);

  // Team Invite & Edit Permissions Modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    full_name: '',
    email: '',
    designation: 'Operations Coordinator',
    role: 'admin' as 'admin' | 'reviewer',
    password: '',
    permissions: ['dashboard_access', 'view_hospitals', 'view_inventory'] as AdminPermission[],
  });
  const [inviteSaving, setInviteSaving] = useState(false);
  const [editMember, setEditMember] = useState<User | null>(null);
  const [editPerms, setEditPerms] = useState<AdminPermission[]>([]);
  const [editStatus, setEditStatus] = useState<'Active' | 'Suspended' | 'Inactive'>('Active');

  const load = async () => {
    setLoading(true);
    try {
      if (section === 'hospitals') {
        const res = await apiRequest<{ hospitals: Hospital[] }>('/hospitals');
        setHospitals(res.hospitals);
      } else if (section === 'pharmacists') {
        const [uRes, hRes] = await Promise.all([
          apiRequest<{ users: User[] }>('/users?role=pharmacist'),
          hasPermission('view_hospitals')
            ? apiRequest<{ hospitals: Hospital[] }>('/hospitals')
            : Promise.resolve({ hospitals: [] as Hospital[] }),
        ]);
        setUsers(uRes.users);
        setHospitals(hRes.hospitals);
      } else if (section === 'users') {
        const res = await apiRequest<{ users: User[] }>('/users');
        setUsers(res.users);
      } else if (section === 'team') {
        const res = await apiRequest<{ members: User[]; invitations: TeamInvitation[] }>('/team');
        setTeamMembers(res.members);
        setInvitations(res.invitations);
      } else if (section === 'activity-logs') {
        const res = await apiRequest<{ logs: ActivityLog[] }>('/activity-logs');
        setLogs(res.logs);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load management data.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [syncVersion, section]);

  // --- Hospital Management Actions ---
  const openHospitalDetail = async (id: string) => {
    try {
      const res = await apiRequest(`/hospitals/${id}`);
      setHospDetail(res);
    } catch (err: any) {
      notify(err.message || 'Could not load hospital profile.', 'error');
    }
  };

  const updateHospitalStatus = async (id: string, updates: { verification_status?: string; account_status?: string }) => {
    try {
      await apiRequest(`/hospitals/${id}`, { method: 'PATCH', body: updates });
      notify('Hospital status updated.');
      await load();
      if (hospDetail?.hospital?.id === id) {
        await openHospitalDetail(id);
      }
    } catch (err: any) {
      notify(err.message || 'Update failed.', 'error');
    }
  };

  // --- Pharmacist / User Actions ---
  const handleAddPharmacist = async (e: React.FormEvent) => {
    e.preventDefault();
    setPharmaSaving(true);
    try {
      await apiRequest('/users/pharmacist', { method: 'POST', body: pharmaForm });
      notify('Pharmacist account created and linked to hospital.');
      setPharmaOpen(false);
      setPharmaForm({ full_name: '', email: '', phone: '', designation: 'Clinical Pharmacist', hospital_id: '', password: '' });
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not add pharmacist.', 'error');
    } finally {
      setPharmaSaving(false);
    }
  };

  const handleToggleUserStatus = async (target: User, nextStatus: 'Active' | 'Suspended' | 'Inactive') => {
    try {
      await apiRequest(`/users/${target.id}/status`, { method: 'PATCH', body: { status: nextStatus } });
      notify(`${target.full_name} marked ${nextStatus}.`);
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not update user status.', 'error');
    }
  };

  // --- Team Management Actions ---
  const togglePerm = (list: AdminPermission[], setList: (p: AdminPermission[]) => void, perm: AdminPermission) => {
    setList(list.includes(perm) ? list.filter((p) => p !== perm) : [...list, perm]);
  };

  const handleInviteColleague = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteSaving(true);
    try {
      const res = await apiRequest<{ email: string }>('/team/invite', {
        method: 'POST',
        body: inviteForm,
      });
      notify(`Invited ${res.email} with ${inviteForm.permissions.length} permission(s).`);
      setInviteOpen(false);
      setInviteForm({
        full_name: '',
        email: '',
        designation: 'Operations Coordinator',
        role: 'admin',
        password: '',
        permissions: ['dashboard_access', 'view_hospitals', 'view_inventory'],
      });
      await load();
    } catch (err: any) {
      notify(err.message || 'Could not invite team member.', 'error');
    } finally {
      setInviteSaving(false);
    }
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editMember) return;
    try {
      await apiRequest(`/team/${editMember.id}`, {
        method: 'PATCH',
        body: { permissions: editPerms, status: editStatus },
      });
      notify(`Updated permissions for ${editMember.full_name}. Enforced immediately across API & UI.`);
      setEditMember(null);
      await load();
    } catch (err: any) {
      notify(err.message || 'Failed to save permissions.', 'error');
    }
  };

  const handleRemoveMember = async (member: User) => {
    try {
      await apiRequest(`/team/${member.id}`, { method: 'DELETE' });
      notify(`Removed ${member.full_name} from admin team.`);
      await load();
    } catch (err: any) {
      notify(err.message || 'Unable to remove member.', 'error');
    }
  };

  const q = search.trim().toLowerCase();

  // ================= 1. HOSPITAL MANAGEMENT =================
  if (section === 'hospitals') {
    const filteredHosp = hospitals.filter(
      (h) =>
        !q ||
        h.name.toLowerCase().includes(q) ||
        h.registration_number.toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q)
    );

    return (
      <div className="space-y-6">
        <PageHeader
          title="Hospital Management"
          subtitle="Inspect complete hospital profiles, registration credentials, inventories, requests, and account lifecycle controls."
        />

        <SurfaceCard padding="p-4">
          <div className="relative">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search hospital name, registration number, or city..."
              className={`${inputClass} pl-9`}
            />
          </div>
        </SurfaceCard>

        <SurfaceCard padding="p-0">
          {loading ? (
            <div className="p-6"><LoadingBlock rows={5} /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[11px] font-medium text-[#718096]">
                    <th className="py-3 pl-5 pr-3">Hospital</th>
                    <th className="py-3 px-3">Registration / HFR</th>
                    <th className="py-3 px-3 text-right">Stock / Alerts</th>
                    <th className="py-3 px-3">Verification</th>
                    <th className="py-3 px-3">Account</th>
                    <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EDF2] text-sm">
                  {filteredHosp.map((h) => (
                    <tr key={h.id} className="hover:bg-[#F7F9FC]/80">
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="font-semibold text-[#253449]">{h.name}</div>
                        <div className="text-xs text-[#718096]">
                          {h.contact_person} · {h.city}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-xs text-[#4A5568]">
                        <div>{h.registration_number}</div>
                        <div className="text-[#94A3B8]">{h.hfr_id || 'No HFR ID'}</div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs">
                        <div className="text-[#253449]">{h.stats?.totalUnits ?? 0} units</div>
                        <div className="text-[#991B1B]">
                          {(h.stats?.criticalStockCount ?? 0) + (h.stats?.lowStockCount ?? 0)} alerts
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        <StatusTag status={h.verification_status} />
                      </td>
                      <td className="py-3.5 px-3">
                        <StatusTag status={h.account_status} />
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button type="button" onClick={() => openHospitalDetail(h.id)} className={secondaryBtnClass}>
                            <Eye className="w-3.5 h-3.5" /> Profile
                          </button>
                          {hasPermission('edit_hospitals') && h.verification_status !== 'Verified' && (
                            <button
                              type="button"
                              onClick={() => updateHospitalStatus(h.id, { verification_status: 'Verified', account_status: 'Active' })}
                              className={softMintBtnClass}
                            >
                              Approve
                            </button>
                          )}
                          {hasPermission('edit_hospitals') && h.account_status === 'Active' && (
                            <button
                              type="button"
                              onClick={() => updateHospitalStatus(h.id, { account_status: 'Suspended' })}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FCE5E5] text-[#991B1B] hover:bg-[#FAD2D2]"
                            >
                              Suspend
                            </button>
                          )}
                          {hasPermission('edit_hospitals') && h.account_status !== 'Active' && (
                            <button
                              type="button"
                              onClick={() => updateHospitalStatus(h.id, { account_status: 'Active' })}
                              className={softMintBtnClass}
                            >
                              Activate
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>

        {/* Full Hospital Profile Modal */}
        <Modal
          open={Boolean(hospDetail)}
          onClose={() => setHospDetail(null)}
          title={hospDetail?.hospital?.name || ''}
          subtitle={hospDetail ? `Reg: ${hospDetail.hospital.registration_number} · ${hospDetail.hospital.city}` : undefined}
          maxWidth="max-w-4xl"
        >
          {hospDetail && (
            <div className="space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2]">
                <div>
                  <span className="text-[#718096] block">Verification</span>
                  <div className="mt-1"><StatusTag status={hospDetail.hospital.verification_status} /></div>
                </div>
                <div>
                  <span className="text-[#718096] block">Account Status</span>
                  <div className="mt-1"><StatusTag status={hospDetail.hospital.account_status} /></div>
                </div>
                <div>
                  <span className="text-[#718096] block">Contact</span>
                  <span className="font-semibold text-[#253449]">{hospDetail.hospital.contact_person}</span>
                  <div className="text-[#718096]">{hospDetail.hospital.phone}</div>
                </div>
                <div>
                  <span className="text-[#718096] block">Capacity</span>
                  <span className="font-mono font-semibold text-[#253449]">{hospDetail.hospital.beds} beds</span>
                </div>
              </div>

              <div>
                <h4 className="font-semibold text-sm text-[#253449] mb-2">
                  Hospital Inventory ({hospDetail.inventory.length} batches)
                </h4>
                {hospDetail.inventory.length === 0 ? (
                  <p className="text-[#718096]">No inventory records.</p>
                ) : (
                  <div className="max-h-48 overflow-auto border border-[#E7EDF2] rounded-xl">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#F7F9FC] border-b border-[#E7EDF2] text-[#718096]">
                        <tr>
                          <th className="py-2 px-3">Medicine</th>
                          <th className="py-2 px-3">Batch</th>
                          <th className="py-2 px-3 text-right">Available / Min</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E7EDF2]">
                        {hospDetail.inventory.map((i: any) => (
                          <tr key={i.id}>
                            <td className="py-2 px-3 font-medium text-[#253449]">{i.medicine_name}</td>
                            <td className="py-2 px-3 font-mono">{i.batch_number}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {i.available_quantity} / {i.minimum_required}
                            </td>
                            <td className="py-2 px-3"><StatusTag status={i.stock_status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <h4 className="font-semibold text-sm text-[#253449] mb-2">
                    Recent Medicine Requests ({hospDetail.requests.length})
                  </h4>
                  <div className="space-y-1.5 max-h-40 overflow-auto">
                    {hospDetail.requests.map((r: any) => (
                      <div key={r.id} className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2] flex justify-between items-center">
                        <div>
                          <div className="font-medium text-[#253449]">{r.medicine_name} ({r.requested_quantity})</div>
                          <div className="text-[#718096]">{r.requester_hospital_name} ← {r.supplier_hospital_name}</div>
                        </div>
                        <StatusTag status={r.status} />
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold text-sm text-[#253449] mb-2">
                    Transfer History ({hospDetail.transfers.length})
                  </h4>
                  <div className="space-y-1.5 max-h-40 overflow-auto">
                    {hospDetail.transfers.map((t: any) => (
                      <div key={t.id} className="p-2.5 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2] flex justify-between items-center">
                        <div>
                          <div className="font-medium text-[#253449]">{t.id} · {t.medicine_name} ({t.quantity})</div>
                          <div className="text-[#718096]">{t.sender_hospital_name} → {t.receiver_hospital_name}</div>
                        </div>
                        <StatusTag status={t.status} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  // ================= 2. PHARMACIST & USER MANAGEMENT =================
  if (section === 'pharmacists' || section === 'users') {
    const filteredUsers = users.filter(
      (u) =>
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.hospital_name || '').toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );

    return (
      <div className="space-y-6">
        <PageHeader
          title={section === 'pharmacists' ? 'Pharmacist Management' : 'User Management'}
          subtitle={
            section === 'pharmacists'
              ? 'Manage hospital-linked pharmacist accounts responsible for inventory accuracy and transfer preparation.'
              : 'All registered administrators, reviewers, hospital leads, and pharmacists across MedTrust.'
          }
          action={
            section === 'pharmacists' && hasPermission('manage_pharmacists') ? (
              <button type="button" onClick={() => setPharmaOpen(true)} className={primaryBtnClass}>
                <Plus className="w-4 h-4" /> Add Pharmacist
              </button>
            ) : undefined
          }
        />

        <SurfaceCard padding="p-4">
          <div className="relative">
            <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, role, or associated hospital..."
              className={`${inputClass} pl-9`}
            />
          </div>
        </SurfaceCard>

        <SurfaceCard padding="p-0">
          {loading ? (
            <div className="p-6"><LoadingBlock rows={5} /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[11px] font-medium text-[#718096]">
                    <th className="py-3 pl-5 pr-3">User</th>
                    <th className="py-3 px-3">Role & Designation</th>
                    <th className="py-3 px-3">Hospital / Org</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 pl-3 pr-5 text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E7EDF2] text-sm">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F7F9FC]/80">
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={u.full_name} url={u.avatar_url} size="sm" />
                          <div>
                            <div className="font-semibold text-[#253449]">{u.full_name}</div>
                            <div className="text-xs text-[#718096]">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-xs">
                        <div className="font-medium text-[#253449] capitalize">{u.role}</div>
                        <div className="text-[#718096]">{u.designation}</div>
                      </td>
                      <td className="py-3.5 px-3 text-xs text-[#4A5568]">
                        {u.hospital_name ? (
                          <span className="inline-flex items-center gap-1">
                            <Building2 className="w-3.5 h-3.5 text-[#1E6B57]" /> {u.hospital_name}
                          </span>
                        ) : (
                          'MedTrust Central Network'
                        )}
                      </td>
                      <td className="py-3.5 px-3">
                        <StatusTag status={u.status} />
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right">
                        {u.is_primary_admin ? (
                          <span className="text-xs text-[#718096]">Primary Admin</span>
                        ) : u.status === 'Active' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u, 'Suspended')}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#FCE5E5] text-[#991B1B]"
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u, 'Active')}
                            className={softMintBtnClass}
                          >
                            Reactivate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SurfaceCard>

        <Modal open={pharmaOpen} onClose={() => setPharmaOpen(false)} title="Add Hospital Pharmacist">
          <form onSubmit={handleAddPharmacist} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Full Name *</label>
                <input required value={pharmaForm.full_name} onChange={(e) => setPharmaForm({ ...pharmaForm, full_name: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Email *</label>
                <input type="email" required value={pharmaForm.email} onChange={(e) => setPharmaForm({ ...pharmaForm, email: e.target.value })} className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Associated Hospital *</label>
                <select required value={pharmaForm.hospital_id} onChange={(e) => setPharmaForm({ ...pharmaForm, hospital_id: e.target.value })} className={inputClass}>
                  <option value="">Select hospital...</option>
                  {hospitals.map((h) => (
                    <option key={h.id} value={h.id}>{h.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Initial Password *</label>
                <input type="password" required minLength={8} value={pharmaForm.password} onChange={(e) => setPharmaForm({ ...pharmaForm, password: e.target.value })} className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Phone</label>
                <input value={pharmaForm.phone} onChange={(e) => setPharmaForm({ ...pharmaForm, phone: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Designation</label>
                <input value={pharmaForm.designation} onChange={(e) => setPharmaForm({ ...pharmaForm, designation: e.target.value })} className={inputClass} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPharmaOpen(false)} className={secondaryBtnClass}>Cancel</button>
              <button type="submit" disabled={pharmaSaving} className={primaryBtnClass}>
                {pharmaSaving ? 'Creating...' : 'Create Pharmacist'}
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // ================= 3. TEAM MANAGEMENT – INVITE COLLEAGUES =================
  if (section === 'team') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Team Management & Granular Permissions"
          subtitle="Invite colleagues with tailored module permissions. Every permission is strictly enforced across both navigation and backend APIs."
          action={
            <button type="button" onClick={() => setInviteOpen(true)} className={primaryBtnClass}>
              <UserPlus className="w-4 h-4" />
              Invite Colleague
            </button>
          }
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <SurfaceCard className="lg:col-span-8" padding="p-0">
            <div className="p-5 border-b border-[#E7EDF2]">
              <h2 className="text-base font-semibold text-[#253449]">Administrative Team Members</h2>
              <p className="text-xs text-[#718096]">Primary administrator retains irrevocable full control.</p>
            </div>
            {loading ? (
              <div className="p-6"><LoadingBlock rows={4} /></div>
            ) : (
              <div className="divide-y divide-[#E7EDF2]">
                {teamMembers.map((m) => (
                  <div key={m.id} className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <Avatar name={m.full_name} url={m.avatar_url} size="md" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-[#253449]">{m.full_name}</span>
                          {m.is_primary_admin && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E6B57] bg-[#EAF7F1] px-2 py-0.5 rounded-md">
                              <Shield className="w-3 h-3" /> Primary Admin
                            </span>
                          )}
                          <StatusTag status={m.status} />
                        </div>
                        <div className="text-xs text-[#718096] mt-0.5">
                          {m.designation} · {m.email}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {m.is_primary_admin ? (
                            <span className="text-xs text-[#1E6B57] font-medium">Full Unrestricted Access (14/14 permissions)</span>
                          ) : (
                            m.permissions.map((p) => (
                              <span key={p} className="text-[11px] px-2 py-0.5 rounded bg-[#F7F9FC] border border-[#E7EDF2] text-[#4A5568]">
                                {ALL_ADMIN_PERMISSIONS.find((x) => x.key === p)?.label || p}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>

                    {!m.is_primary_admin && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditMember(m);
                            setEditPerms([...m.permissions]);
                            setEditStatus(m.status === 'Active' ? 'Active' : 'Suspended');
                          }}
                          className={secondaryBtnClass}
                        >
                          <Sliders className="w-3.5 h-3.5" /> Permissions
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m)}
                          aria-label={`Remove ${m.full_name}`}
                          className="p-2 rounded-lg text-[#991B1B] bg-[#FCE5E5]/70 hover:bg-[#FCE5E5]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>

          <SurfaceCard className="lg:col-span-4 space-y-3">
            <h2 className="text-base font-semibold text-[#253449]">Invitation Log</h2>
            <p className="text-xs text-[#718096]">Colleagues invited to join the MedTrust administrative workspace.</p>
            {invitations.length === 0 ? (
              <EmptyState title="No Invitations Yet" description="Click Invite Colleague to onboard an admin or reviewer with specific permissions." />
            ) : (
              <div className="space-y-2.5">
                {invitations.map((inv) => (
                  <div key={inv.id} className="p-3 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#253449]">{inv.full_name}</span>
                      <StatusTag status={inv.status} />
                    </div>
                    <div className="text-[#718096]">{inv.email} · {inv.designation}</div>
                    <div className="text-[11px] text-[#94A3B8]">
                      Invited by {inv.invited_by_name} · {inv.permissions.length} perms
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SurfaceCard>
        </div>

        {/* Invite Colleague Modal */}
        <Modal
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          title="Invite Colleague to MedTrust"
          subtitle="Assign exact granular permissions enforced on both sidebar navigation and API routes."
          maxWidth="max-w-2xl"
        >
          <form onSubmit={handleInviteColleague} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Full Name *</label>
                <input
                  required
                  value={inviteForm.full_name}
                  onChange={(e) => setInviteForm({ ...inviteForm, full_name: e.target.value })}
                  placeholder="e.g. Rohan Kulkarni"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Email Address *</label>
                <input
                  type="email"
                  required
                  value={inviteForm.email}
                  onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                  placeholder="rohan@medtrust.demo"
                  className={inputClass}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Designation *</label>
                <input
                  required
                  value={inviteForm.designation}
                  onChange={(e) => setInviteForm({ ...inviteForm, designation: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Role *</label>
                <select
                  value={inviteForm.role}
                  onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as 'admin' | 'reviewer' })}
                  className={inputClass}
                >
                  <option value="admin">Sub-Administrator</option>
                  <option value="reviewer">Compliance Reviewer</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Initial Password *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={inviteForm.password}
                  onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
                  placeholder="Min 8 characters"
                  className={inputClass}
                />
              </div>
            </div>

            {inviteForm.role === 'admin' && (
              <div className="space-y-2 pt-2 border-t border-[#E7EDF2]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#253449]">Granular Permission Controls</span>
                  <span className="text-[11px] text-[#718096]">{inviteForm.permissions.length} selected</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2]">
                  {ALL_ADMIN_PERMISSIONS.map((perm) => (
                    <label key={perm.key} className="flex items-center gap-2 text-xs text-[#253449] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={inviteForm.permissions.includes(perm.key)}
                        onChange={() =>
                          togglePerm(inviteForm.permissions, (p) => setInviteForm({ ...inviteForm, permissions: p }), perm.key)
                        }
                        className="rounded accent-[#1E6B57]"
                      />
                      <span>{perm.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setInviteOpen(false)} className={secondaryBtnClass}>
                Cancel
              </button>
              <button type="submit" disabled={inviteSaving} className={primaryBtnClass}>
                {inviteSaving ? 'Sending Invite...' : 'Create & Invite Member'}
              </button>
            </div>
          </form>
        </Modal>

        {/* Edit Member Permissions Modal */}
        <Modal
          open={Boolean(editMember)}
          onClose={() => setEditMember(null)}
          title={editMember ? `Edit Permissions — ${editMember.full_name}` : ''}
          subtitle={editMember?.email}
          maxWidth="max-w-2xl"
        >
          {editMember && (
            <form onSubmit={handleSavePermissions} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#253449] mb-1">Account Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as any)}
                  className={inputClass}
                >
                  <option value="Active">Active</option>
                  <option value="Suspended">Suspended (Disabled)</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2]">
                {ALL_ADMIN_PERMISSIONS.map((perm) => (
                  <label key={perm.key} className="flex items-center gap-2 text-xs text-[#253449] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editPerms.includes(perm.key)}
                      onChange={() => togglePerm(editPerms, setEditPerms, perm.key)}
                      className="rounded accent-[#1E6B57]"
                    />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditMember(null)} className={secondaryBtnClass}>Cancel</button>
                <button type="submit" className={primaryBtnClass}>Save Permissions</button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    );
  }

  // ================= 4. ACTIVITY LOGS =================
  const filteredLogs = logs.filter(
    (l) =>
      !q ||
      l.action.toLowerCase().includes(q) ||
      l.actor_name.toLowerCase().includes(q) ||
      l.details.toLowerCase().includes(q)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Activity Logs"
        subtitle="Chronological audit trail of logins, inventory modifications, medicine requests, transfers, and compliance reviews."
      />
      <SurfaceCard padding="p-4">
        <div className="relative">
          <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter logs by action, actor, or details..."
            className={`${inputClass} pl-9`}
          />
        </div>
      </SurfaceCard>
      <SurfaceCard padding="p-0">
        {loading ? (
          <div className="p-6"><LoadingBlock rows={6} /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7EDF2] bg-[#F7F9FC]/70 text-[#718096]">
                  <th className="py-3 pl-5 pr-3">Timestamp</th>
                  <th className="py-3 px-3">Actor</th>
                  <th className="py-3 px-3">Action</th>
                  <th className="py-3 px-3">Entity</th>
                  <th className="py-3 pl-3 pr-5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7EDF2]">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F7F9FC]/80">
                    <td className="py-3 pl-5 pr-3 font-mono text-[#718096] whitespace-nowrap">
                      {formatDateTime(log.created_at)}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#253449]">{log.actor_name}</div>
                      <div className="text-[11px] text-[#718096] capitalize">{log.actor_role}</div>
                    </td>
                    <td className="py-3 px-3 font-medium text-[#1E6B57]">{log.action}</td>
                    <td className="py-3 px-3 font-mono text-[#4A5568]">
                      {log.entity_type} {log.entity_id ? `· ${log.entity_id}` : ''}
                    </td>
                    <td className="py-3 pl-3 pr-5 text-[#4A5568]">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SurfaceCard>
    </div>
  );
}
