import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ShieldCheck, ArrowRight, Building2, Eye, EyeOff, CheckCircle2, FileUp, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { inputClass, primaryBtnClass, secondaryBtnClass } from '../components/ui';

export function LoginPage() {
  const { login, loading, notify } = useAuth();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState('');

  // Hospital registration form state
  const [regForm, setRegForm] = useState({
    name: '',
    registration_number: '',
    hfr_id: '',
    contact_person: '',
    email: '',
    password: '',
    phone: '',
    address: '',
    city: 'Hyderabad',
    state: 'Telangana',
    postal_code: '500034',
    beds: '150',
    cert_file_name: 'Clinical_Establishment_Certificate.pdf',
  });
  const [regSubmitting, setRegSubmitting] = useState(false);
  const [regSuccess, setRegSuccess] = useState('');

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await login(email.trim(), password);
      window.history.pushState({}, '', '/dashboard');
    } catch (err: any) {
      setError(err.message || 'Unable to sign in. Please check your credentials.');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setRegSuccess('');
    setRegSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/register-hospital', {
        method: 'POST',
        body: { ...regForm, beds: Number(regForm.beds) || 100 },
      });
      setRegSuccess(res.message);
      notify('Hospital registration submitted for reviewer verification.');
      setRegForm({
        name: '',
        registration_number: '',
        hfr_id: '',
        contact_person: '',
        email: '',
        password: '',
        phone: '',
        address: '',
        city: 'Hyderabad',
        state: 'Telangana',
        postal_code: '500034',
        beds: '150',
        cert_file_name: 'Clinical_Establishment_Certificate.pdf',
      });
    } catch (err: any) {
      setError(err.message || 'Registration submission failed.');
    } finally {
      setRegSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F9FC] flex flex-col">
      {/* Clean single-row header */}
      <header className="w-full bg-white border-b border-[#E7EDF2]">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 rounded-lg bg-[#EAF7F1] border border-[#A8DCCB] flex items-center justify-center text-[#1E6B57]">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="text-lg font-bold tracking-tight text-[#253449]" style={{ fontFamily: 'var(--font-display)' }}>
              MedTrust
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signin' ? 'register' : 'signin');
                setError('');
                setRegSuccess('');
              }}
              className={secondaryBtnClass}
            >
              {mode === 'signin' ? (
                <>
                  <Building2 className="w-4 h-4 text-[#1E6B57]" />
                  Register Hospital
                </>
              ) : (
                'Back to Sign In'
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Visual & Value Showcase */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-7 flex flex-col justify-between bg-white rounded-2xl border border-[#E7EDF2] p-7 lg:p-9 shadow-[0_1px_4px_rgba(37,52,73,0.04)]"
        >
          <div>
            <p className="text-xs font-medium text-[#1E6B57]">
              Essential Medicine Network · Hyderabad Prototype
            </p>
            <h1 className="mt-3 text-3xl lg:text-4xl font-bold tracking-tight text-[#253449] leading-tight [text-wrap:balance]">
              Prevent critical medicine stockouts across connected hospitals.
            </h1>
            <p className="mt-3 text-sm lg:text-base text-[#718096] max-w-xl leading-relaxed">
              MedTrust coordinates real-time pharmacy inventory, surplus redistribution, manual hospital verification, and rapid inter-hospital transfers in one unified light-themed workspace.
            </p>
          </div>

          <div className="my-7 rounded-xl overflow-hidden border border-[#E7EDF2] bg-[#EDF5FC] aspect-[16/9]">
            <img
              src="/src/assets/images/login_healthcare_network_1796876815167.jpg"
              alt="Modern bright hospital pharmacy and clinical atrium"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#E7EDF2]">
            <div>
              <div className="text-sm font-semibold text-[#253449]">Live Stock Visibility</div>
              <p className="mt-1 text-xs text-[#718096]">
                Detect low-stock, critical reserves, and near-expiry surplus before wastage occurs.
              </p>
            </div>
            <div>
              <div className="text-sm font-semibold text-[#253449]">Synchronized Requests</div>
              <p className="mt-1 text-xs text-[#718096]">
                Single canonical exchange records keep requesting and supplying hospitals in lockstep.
              </p>
            </div>
            <div>
              <div className="text-sm font-semibold text-[#253449]">Role-Based Governance</div>
              <p className="mt-1 text-xs text-[#718096]">
                Dedicated workflows for Administrators, Reviewers, Hospitals, and Pharmacists.
              </p>
            </div>
          </div>
        </motion.section>

        {/* Right Sign-In / Registration Form */}
        <motion.section
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-5 bg-white rounded-2xl border border-[#E7EDF2] p-7 lg:p-8 shadow-[0_1px_4px_rgba(37,52,73,0.04)] flex flex-col justify-center"
        >
          {mode === 'signin' ? (
            <div>
              <div className="mb-6">
                <h2 className="text-2xl font-bold text-[#253449]">Sign in to MedTrust</h2>
                <p className="mt-1 text-sm text-[#718096]">
                  Enter your institutional credentials to access your role dashboard.
                </p>
              </div>

              {error && (
                <div role="alert" aria-live="assertive" className="mb-4 px-3.5 py-2.5 rounded-lg bg-[#FCE5E5] text-[#991B1B] text-xs font-medium">
                  {error}
                </div>
              )}

              <form onSubmit={handleSignIn} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-medium text-[#253449] mb-1.5">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@medtrust.demo"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-[#253449] mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPwd ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      aria-label={showPwd ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#718096] hover:text-[#253449]"
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button type="submit" disabled={loading} className={`${primaryBtnClass} w-full py-2.5 mt-2`}>
                  {loading ? 'Verifying credentials...' : 'Sign In'}
                  {!loading && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>

              <div className="mt-7 pt-6 border-t border-[#E7EDF2] space-y-3">
                <div className="flex items-start gap-2.5 text-xs text-[#718096]">
                  <Lock className="w-4 h-4 text-[#1E6B57] shrink-0 mt-0.5" />
                  <p>
                    Role-based access redirects Administrators, Reviewers, Hospitals, and Pharmacists to their authorized workspaces automatically.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#EDF5FC] border border-[#C9E5F5]/70 text-xs text-[#253449]">
                  <div className="font-semibold">Onboarding a new facility?</div>
                  <p className="mt-0.5 text-[#718096]">
                    Submit your hospital registration certificate for manual verification by a MedTrust Compliance Reviewer.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError('');
                    }}
                    className="mt-2 font-semibold text-[#1D557A] hover:underline"
                  >
                    Start Hospital Registration →
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <div className="mb-5">
                <h2 className="text-xl font-bold text-[#253449]">Hospital Registration Application</h2>
                <p className="mt-1 text-xs text-[#718096]">
                  Submitted applications enter the Reviewer verification queue for manual document inspection.
                </p>
              </div>

              {error && (
                <div role="alert" aria-live="assertive" className="mb-4 px-3.5 py-2.5 rounded-lg bg-[#FCE5E5] text-[#991B1B] text-xs font-medium">
                  {error}
                </div>
              )}

              {regSuccess && (
                <div role="status" aria-live="polite" className="mb-4 p-3.5 rounded-xl bg-[#DDF3E6] text-[#166534] text-xs flex items-start gap-2.5">
                  <CheckCircle2 aria-hidden="true" className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Application Submitted</div>
                    <p className="mt-0.5">{regSuccess}</p>
                  </div>
                </div>
              )}

              <form onSubmit={handleRegister} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-name" className="block text-xs font-medium text-[#253449] mb-1">Hospital Name *</label>
                    <input
                      id="reg-name"
                      required
                      value={regForm.name}
                      onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                      placeholder="e.g. Jubilee Care Hospital"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-number" className="block text-xs font-medium text-[#253449] mb-1">Registration Number *</label>
                    <input
                      id="reg-number"
                      required
                      value={regForm.registration_number}
                      onChange={(e) => setRegForm({ ...regForm, registration_number: e.target.value })}
                      placeholder="TS-HYD-CLIN-2026-..."
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-hfr" className="block text-xs font-medium text-[#253449] mb-1">HFR ID (Optional)</label>
                    <input
                      id="reg-hfr"
                      value={regForm.hfr_id}
                      onChange={(e) => setRegForm({ ...regForm, hfr_id: e.target.value })}
                      placeholder="IN361000..."
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-beds" className="block text-xs font-medium text-[#253449] mb-1">Bed Capacity *</label>
                    <input
                      id="reg-beds"
                      type="number"
                      min={10}
                      required
                      value={regForm.beds}
                      onChange={(e) => setRegForm({ ...regForm, beds: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-contact" className="block text-xs font-medium text-[#253449] mb-1">Contact Person *</label>
                    <input
                      id="reg-contact"
                      required
                      value={regForm.contact_person}
                      onChange={(e) => setRegForm({ ...regForm, contact_person: e.target.value })}
                      placeholder="Dr. Full Name"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-phone" className="block text-xs font-medium text-[#253449] mb-1">Phone Number *</label>
                    <input
                      id="reg-phone"
                      required
                      value={regForm.phone}
                      onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                      placeholder="+91 40 ..."
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-medium text-[#253449] mb-1">Official Email *</label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={regForm.email}
                      onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                      placeholder="admin@hospital.org"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-password" className="block text-xs font-medium text-[#253449] mb-1">Account Password *</label>
                    <input
                      id="reg-password"
                      type="password"
                      required
                      minLength={8}
                      value={regForm.password}
                      onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                      placeholder="Min 8 characters"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="reg-address" className="block text-xs font-medium text-[#253449] mb-1">Street Address *</label>
                  <input
                    id="reg-address"
                    required
                    value={regForm.address}
                    onChange={(e) => setRegForm({ ...regForm, address: e.target.value })}
                    placeholder="Street, Locality, Hyderabad"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#253449] mb-1">Registration Certificate (PDF/Image)</label>
                  <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border border-dashed border-[#C9E5F5] bg-[#F7F9FC] cursor-pointer hover:bg-[#EDF5FC] transition-colors text-xs text-[#253449]">
                    <FileUp className="w-4 h-4 text-[#1D557A] shrink-0" />
                    <span className="truncate flex-1">{regForm.cert_file_name}</span>
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) setRegForm({ ...regForm, cert_file_name: f.name });
                      }}
                    />
                  </label>
                </div>

                <div className="flex items-center gap-2.5 pt-2">
                  <button type="submit" disabled={regSubmitting} className={`${primaryBtnClass} flex-1`}>
                    {regSubmitting ? 'Submitting...' : 'Submit for Manual Review'}
                  </button>
                  <button type="button" onClick={() => setMode('signin')} className={secondaryBtnClass}>
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}
        </motion.section>
      </main>
    </div>
  );
}
