import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Flag,
  Search,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, formatDateTime } from '../lib/api';
import {
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatusTag,
  SurfaceCard,
  inputClass,
  primaryBtnClass,
  secondaryBtnClass,
  softMintBtnClass,
} from '../components/ui';
import type { Hospital, HospitalDocument } from '../types';

const COMMON_MISSING_DOCS = [
  'Valid Clinical Establishment Registration Certificate',
  'Renewed Pharmacy License (Form 20 / 21C)',
  'HFR Registration Confirmation',
  'Fire & Safety NOC',
  'Cold-Chain Storage Compliance Declaration',
];

const COMMON_MISMATCHES = [
  'Registration number mismatch on certificate',
  'Hospital address differs from uploaded document',
  'Expired certificate validity date',
  'Illegible / cropped official stamp or signature',
];

export function ReviewerPage({ mode }: { mode: 'applications' | 'verification' | 'verified' }) {
  const { syncVersion, notify } = useAuth();
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Selected hospital detail & document viewer
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Hospital | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [activeDoc, setActiveDoc] = useState<HospitalDocument | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [zoom, setZoom] = useState(1);

  // Review form
  const [comments, setComments] = useState('');
  const [missingDocs, setMissingDocs] = useState<string[]>([]);
  const [mismatches, setMismatches] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const loadList = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ hospitals: Hospital[] }>('/hospitals');
      setHospitals(res.hospitals);
      if (!selectedId && res.hospitals.length > 0 && mode === 'verification') {
        const firstPending =
          res.hospitals.find((h) => ['Pending', 'Under Review', 'Additional Docs Required'].includes(h.verification_status)) ||
          res.hospitals[0];
        openDetail(firstPending.id);
      }
    } catch (err: any) {
      notify(err.message || 'Unable to load hospital applications.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const res = await apiRequest<{ hospital: Hospital }>(`/hospitals/${id}`);
      setDetail(res.hospital);
      const firstDoc = res.hospital.documents?.[0] || null;
      setActiveDoc(firstDoc);
      setPageIdx(0);
      setZoom(1);
    } catch (err: any) {
      notify(err.message || 'Unable to load application details.', 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, [syncVersion, mode]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return hospitals.filter((h) => {
      if (mode === 'verified' && h.verification_status !== 'Verified') return false;
      if (mode === 'applications' && statusFilter !== 'All' && h.verification_status !== statusFilter) return false;
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.registration_number.toLowerCase().includes(q) ||
        h.city.toLowerCase().includes(q)
      );
    });
  }, [hospitals, mode, search, statusFilter]);

  const submitReview = async (action: 'Approved' | 'Rejected' | 'Requested Additional Documents' | 'Marked Under Review') => {
    if (!detail) return;
    if (!comments.trim()) {
      notify('Please add review comments before submitting your decision.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest(`/hospitals/${detail.id}/review`, {
        method: 'POST',
        body: {
          action,
          comments: comments.trim(),
          missing_docs: missingDocs,
          mismatches,
        },
      });
      notify(`Application ${action}. Notification sent to ${detail.name}.`);
      setComments('');
      setMissingDocs([]);
      setMismatches([]);
      await Promise.all([loadList(), openDetail(detail.id)]);
    } catch (err: any) {
      notify(err.message || 'Review submission failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const updateDocumentStatus = async (docId: string, status: 'Verified' | 'Flagged') => {
    if (!detail) return;
    try {
      await apiRequest(`/hospitals/${detail.id}/documents/${docId}`, {
        method: 'PATCH',
        body: {
          status,
          reviewer_note: status === 'Verified' ? 'Verified during manual inspection.' : 'Flagged for follow-up.',
        },
      });
      notify(`Document marked ${status}.`);
      await openDetail(detail.id);
    } catch (err: any) {
      notify(err.message || 'Could not update document status.', 'error');
    }
  };

  const downloadActiveDocument = () => {
    if (!activeDoc || !detail) return;
    const text = [
      `MEDTRUST MANUAL VERIFICATION COPY`,
      `Hospital: ${detail.name}`,
      `Registration No: ${detail.registration_number}`,
      `Document: ${activeDoc.doc_type} (${activeDoc.file_name})`,
      `Status: ${activeDoc.status}`,
      '',
      ...activeDoc.pages.flatMap((p) => [`--- Page ${p.pageNumber}: ${p.title} ---`, ...p.lines, '']),
    ].join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeDoc.file_name.replace(/\.[^.]+$/, '')}_copy.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleItem = (list: string[], setList: (v: string[]) => void, val: string) => {
    setList(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const activePage = activeDoc?.pages[pageIdx] || null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          mode === 'verified'
            ? 'Verified Hospitals'
            : mode === 'verification'
            ? 'Document Verification Workbench'
            : 'Hospital Registration Applications'
        }
        subtitle="Inspect uploaded registration certificates, confirm registration numbers & HFR details, and record timestamped review decisions."
      />

      <div className="bg-[#EDF5FC] border border-[#C9E5F5] rounded-xl px-4 py-3 text-xs text-[#1D557A] flex items-center gap-2.5">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span>
          <strong>Manual Document Verification:</strong> MedTrust reviewers visually verify submitted facility documents. No automatic government database or external HFR API verification is claimed in this prototype.
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left List Column */}
        <SurfaceCard className="xl:col-span-4 space-y-4">
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#718096] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search hospital or reg number..."
                className={`${inputClass} pl-9`}
              />
            </div>
            {mode !== 'verified' && (
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputClass}>
                <option value="All">All Application Statuses</option>
                <option value="Pending">Pending</option>
                <option value="Under Review">Under Review</option>
                <option value="Additional Docs Required">Additional Docs Required</option>
                <option value="Verified">Approved / Verified</option>
                <option value="Rejected">Rejected</option>
              </select>
            )}
          </div>

          {loading ? (
            <LoadingBlock rows={4} />
          ) : filtered.length === 0 ? (
            <EmptyState title="No Applications" description="No hospitals match your filter." />
          ) : (
            <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
              {filtered.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => openDetail(h.id)}
                  className={`w-full text-left p-3.5 rounded-xl border transition-all ${
                    selectedId === h.id
                      ? 'bg-[#EAF7F1]/60 border-[#1E6B57]'
                      : 'bg-white border-[#E7EDF2] hover:border-[#A8DCCB]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-semibold text-[#253449]">{h.name}</span>
                    <StatusTag status={h.verification_status} />
                  </div>
                  <div className="text-xs font-mono text-[#718096] mt-1">{h.registration_number}</div>
                  <div className="text-[11px] text-[#94A3B8] mt-1">
                    {h.city}, {h.state} · {h.beds} beds · Updated {formatDateTime(h.updated_at)}
                  </div>
                </button>
              ))}
            </div>
          )}
        </SurfaceCard>

        {/* Right Inspection & Document Preview Workspace */}
        <div className="xl:col-span-8 space-y-6">
          {!selectedId ? (
            <SurfaceCard>
              <EmptyState
                title="Select a Hospital Application"
                description="Choose an application from the left queue to inspect its registration certificate, verify particulars, and record a review decision."
              />
            </SurfaceCard>
          ) : detailLoading || !detail ? (
            <SurfaceCard>
              <LoadingBlock rows={6} />
            </SurfaceCard>
          ) : (
            <>
              {/* Hospital Particulars */}
              <SurfaceCard className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-[#E7EDF2]">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-lg font-bold text-[#253449]">{detail.name}</h2>
                      <StatusTag status={detail.verification_status} />
                    </div>
                    <p className="text-xs text-[#718096] mt-1">
                      {detail.address}, {detail.city}, {detail.state} {detail.postal_code}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#718096]">ID: {detail.id}</span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2]">
                    <span className="text-[#718096] block">Registration No.</span>
                    <span className="font-mono font-semibold text-[#253449]">{detail.registration_number}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2]">
                    <span className="text-[#718096] block">HFR ID</span>
                    <span className="font-mono font-semibold text-[#253449]">{detail.hfr_id || 'Not Provided'}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2]">
                    <span className="text-[#718096] block">Contact Person</span>
                    <span className="font-semibold text-[#253449]">{detail.contact_person}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-[#F7F9FC] border border-[#E7EDF2]">
                    <span className="text-[#718096] block">Phone & Beds</span>
                    <span className="font-medium text-[#253449]">
                      {detail.phone} · {detail.beds} beds
                    </span>
                  </div>
                </div>
              </SurfaceCard>

              {/* Document Previewer (PDF / Image with Zoom, Page Navigation, Download) */}
              <SurfaceCard className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-[#253449]">Uploaded Supporting Documents</h3>
                    <p className="text-xs text-[#718096]">
                      Select any certificate to zoom, navigate PDF pages, download, or verify/flag.
                    </p>
                  </div>
                  {activeDoc && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
                        className={secondaryBtnClass}
                        aria-label="Zoom out"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <span className="text-xs font-mono tabular-nums px-2 text-[#253449]">
                        {Math.round(zoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                        className={secondaryBtnClass}
                        aria-label="Zoom in"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={downloadActiveDocument} className={secondaryBtnClass}>
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    </div>
                  )}
                </div>

                {/* Document Selector Tabs */}
                <div className="flex flex-wrap gap-2">
                  {(detail.documents || []).map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => {
                        setActiveDoc(doc);
                        setPageIdx(0);
                        setZoom(1);
                      }}
                      className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium transition-colors ${
                        activeDoc?.id === doc.id
                          ? 'bg-[#EAF7F1] border-[#1E6B57] text-[#1E6B57]'
                          : 'bg-white border-[#E7EDF2] text-[#253449] hover:bg-[#F7F9FC]'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{doc.doc_type}</span>
                      <StatusTag status={doc.status} />
                    </button>
                  ))}
                </div>

                {/* Interactive Document Canvas */}
                {activeDoc && activePage ? (
                  <div className="border border-[#E7EDF2] rounded-xl bg-[#F7F9FC] overflow-hidden">
                    <div className="px-4 py-2.5 bg-white border-b border-[#E7EDF2] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-mono text-[#4A5568]">
                        {activeDoc.file_name} ({activeDoc.mime_type})
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateDocumentStatus(activeDoc.id, 'Verified')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#DDF3E6] text-[#166534] font-medium hover:opacity-90"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Mark Doc Verified
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDocumentStatus(activeDoc.id, 'Flagged')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FCE5E5] text-[#991B1B] font-medium hover:opacity-90"
                        >
                          <Flag className="w-3.5 h-3.5" /> Flag Issue
                        </button>
                      </div>
                    </div>

                    <div className="p-5 overflow-auto max-h-[440px] flex justify-center">
                      <div
                        style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
                        className="transition-transform duration-150 bg-white border border-[#D5E0EA] rounded-lg shadow-sm w-full max-w-lg p-6 space-y-4"
                      >
                        <div className="flex items-center justify-between border-b border-[#E7EDF2] pb-3">
                          <div>
                            <div className="text-[11px] font-mono text-[#718096]">
                              PAGE {activePage.pageNumber} OF {activeDoc.pages.length}
                            </div>
                            <h4 className="text-sm font-bold text-[#253449]">{activePage.title}</h4>
                          </div>
                          {activePage.stampText && (
                            <span className="text-[10px] font-mono px-2 py-1 rounded border border-[#A8DCCB] bg-[#EAF7F1] text-[#1E6B57]">
                              {activePage.stampText}
                            </span>
                          )}
                        </div>

                        {activePage.imageUrl && (
                          <div className="rounded-lg overflow-hidden border border-[#E7EDF2] bg-[#F7F9FC]">
                            <img
                              src={activePage.imageUrl}
                              alt={activePage.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-auto object-contain max-h-72 mx-auto"
                            />
                          </div>
                        )}

                        <div className="space-y-2 text-xs text-[#253449] bg-[#F7F9FC] p-4 rounded-lg border border-[#E7EDF2]">
                          {activePage.lines.map((line, idx) => (
                            <div key={idx} className="leading-relaxed">
                              {line}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* PDF Page Navigation Bar */}
                    <div className="px-4 py-2.5 bg-white border-t border-[#E7EDF2] flex items-center justify-between text-xs">
                      <button
                        type="button"
                        disabled={pageIdx <= 0}
                        onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                        className={secondaryBtnClass}
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Previous Page
                      </button>
                      <span className="font-mono text-[#718096]">
                        Page {pageIdx + 1} / {activeDoc.pages.length}
                      </span>
                      <button
                        type="button"
                        disabled={pageIdx >= activeDoc.pages.length - 1}
                        onClick={() => setPageIdx((p) => Math.min(activeDoc.pages.length - 1, p + 1))}
                        className={secondaryBtnClass}
                      >
                        Next Page
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <EmptyState title="No Documents Uploaded" description="Request supporting documents from this facility." />
                )}
              </SurfaceCard>

              {/* Review Decision Form */}
              <SurfaceCard className="space-y-4">
                <h3 className="text-base font-semibold text-[#253449]">Manual Compliance Decision</h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#253449]">Identify Missing Documents (Optional)</div>
                    {COMMON_MISSING_DOCS.map((docName) => (
                      <label key={docName} className="flex items-start gap-2 text-xs text-[#4A5568] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={missingDocs.includes(docName)}
                          onChange={() => toggleItem(missingDocs, setMissingDocs, docName)}
                          className="mt-0.5 rounded accent-[#1E6B57]"
                        />
                        <span>{docName}</span>
                      </label>
                    ))}
                  </div>
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#253449]">Identify Mismatched Information (Optional)</div>
                    {COMMON_MISMATCHES.map((m) => (
                      <label key={m} className="flex items-start gap-2 text-xs text-[#4A5568] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={mismatches.includes(m)}
                          onChange={() => toggleItem(mismatches, setMismatches, m)}
                          className="mt-0.5 rounded accent-[#1E6B57]"
                        />
                        <span>{m}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#253449] mb-1">Reviewer Comments *</label>
                  <textarea
                    rows={3}
                    value={comments}
                    onChange={(e) => setComments(e.target.value)}
                    placeholder="Record verification findings, certificate number check, or specific follow-up document requests..."
                    className={inputClass}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitReview('Approved')}
                    className={primaryBtnClass}
                  >
                    Approve Hospital
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitReview('Marked Under Review')}
                    className={softMintBtnClass}
                  >
                    Mark Under Review
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitReview('Requested Additional Documents')}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-[#FFF1D6] text-[#92400E] hover:bg-[#FDE6B8] transition-colors"
                  >
                    Request Additional Documents
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => submitReview('Rejected')}
                    className="px-4 py-2 rounded-lg text-sm font-medium bg-[#FCE5E5] text-[#991B1B] hover:bg-[#FAD2D2] transition-colors"
                  >
                    Reject Application
                  </button>
                </div>
              </SurfaceCard>

              {/* Review History */}
              <SurfaceCard>
                <h3 className="text-base font-semibold text-[#253449] mb-3">Review Audit History</h3>
                {(detail.reviews || []).length === 0 ? (
                  <p className="text-xs text-[#718096]">No review actions recorded yet for this application.</p>
                ) : (
                  <div className="space-y-3">
                    {(detail.reviews || []).map((rev) => (
                      <div key={rev.id} className="p-3.5 rounded-xl bg-[#F7F9FC] border border-[#E7EDF2] text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#253449]">{rev.reviewer_name}</span>
                          <div className="flex items-center gap-2">
                            <StatusTag status={rev.action} />
                            <span className="text-[11px] text-[#718096]">{formatDateTime(rev.created_at)}</span>
                          </div>
                        </div>
                        <p className="text-[#4A5568]">{rev.comments}</p>
                        {rev.missing_docs.length > 0 && (
                          <div className="text-[#92400E]">Missing docs: {rev.missing_docs.join(', ')}</div>
                        )}
                        {rev.mismatches.length > 0 && (
                          <div className="text-[#991B1B]">Mismatches: {rev.mismatches.join(', ')}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </SurfaceCard>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
