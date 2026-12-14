import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Lock,
  MessageSquareShare,
  Plus,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
  apiRequest,
  downloadAuthorizedFile,
  formatINR,
  formatShortDate,
  getAuthToken,
  getDaysRemaining,
  hasPerm,
  STAGE_LABELS,
} from '../lib/api';
import type {
  AuthSession,
  EvaluationStatus,
  MasterDataItem,
  OemMaster,
  OemQuotation,
  TenderDetailPayload,
  User,
} from '../types';
import { WorkflowTracker } from './WorkflowTracker';

interface TenderDetailViewProps {
  tenderId: number;
  session: AuthSession;
  initialTab?: string;
  onBack: () => void;
}

type DetailTab =
  | 'overview'
  | 'eligibility'
  | 'oem'
  | 'purchase'
  | 'comparative'
  | 'sales'
  | 'preparation'
  | 'evaluation'
  | 'timeline';

export function TenderDetailView({ tenderId, session, initialTab, onBack }: TenderDetailViewProps) {
  const [data, setData] = useState<TenderDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [tab, setTab] = useState<DetailTab>((initialTab as DetailTab) || 'overview');
  const [busy, setBusy] = useState(false);

  // Reference lists
  const [oemsMaster, setOemsMaster] = useState<OemMaster[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [rejectionReasons, setRejectionReasons] = useState<MasterDataItem[]>([]);
  const [docTypes, setDocTypes] = useState<MasterDataItem[]>([]);

  // Local interactive states
  const [uploadCat, setUploadCat] = useState('Bid Document');
  const [uploadExpiry, setUploadExpiry] = useState('');
  const [uploadConfidential, setUploadConfidential] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  // Edit tender state
  const [editingTender, setEditingTender] = useState(false);
  const [tenderEditForm, setTenderEditForm] = useState<Record<string, string>>({});

  // Eligibility local edits
  const [eligEdits, setEligEdits] = useState<Record<number, {
    applicability: 'Applicable' | 'Not Applicable';
    compliance_status: 'Compliant' | 'Non-Compliant' | 'Pending';
    verification_status: 'Pending' | 'Verified' | 'Flagged';
    supporting_document_id: number | null;
    remarks: string;
  }>>({});
  const [newEligReq, setNewEligReq] = useState('');
  const [newEligCat, setNewEligCat] = useState('Technical');

  // Go/No-Go state
  const [goDecision, setGoDecision] = useState<'GO' | 'NO_GO'>('GO');
  const [noGoReason, setNoGoReason] = useState('');
  const [goRemarks, setGoRemarks] = useState('');

  // OEM Coordination state
  const [linkOemId, setLinkOemId] = useState('');
  const [linkOemNotes, setLinkOemNotes] = useState('');
  const [oemDocForm, setOemDocForm] = useState({
    oem_id: '',
    document_name: '',
    doc_type: 'OEM Authorization Letter',
    expected_date: '',
    expiry_date: '',
    remarks: '',
  });
  const [oemExceptionReason, setOemExceptionReason] = useState('');

  // Purchase Inquiry & Assignment
  const [inquiryForm, setInquiryForm] = useState({
    product: '',
    quantity: '',
    oem_details: '',
    technical_requirements: '',
    required_quotation_date: '',
    priority: 'High',
    remarks: '',
  });
  const [assignExecId, setAssignExecId] = useState('');
  const [assignExpectedDate, setAssignExpectedDate] = useState('');

  // OEM Quotation Form (supports adding new OR creating revision from existing)
  const [revisingQuoteId, setRevisingQuoteId] = useState<number | null>(null);
  const [quoteForm, setQuoteForm] = useState({
    oem_id: '',
    oem_name: '',
    product: '',
    quantity: '1',
    unit_price: '',
    gst_pct: '18',
    freight: '0',
    installation_charges: '0',
    additional_charges: '0',
    warranty: '36 Months Onsite',
    delivery_period: '21 Days',
    payment_terms: '30 Days post CRAC',
    quotation_validity: '60 Days',
    document_id: '',
    remarks: '',
  });

  // Pricing Verification & Sale Price Sheet
  const [verifyRemarks, setVerifyRemarks] = useState('');
  const [selectedQuoteId, setSelectedQuoteId] = useState('');
  const [proposedSellingPrice, setProposedSellingPrice] = useState('');
  const [saleTaxPct, setSaleTaxPct] = useState('18');
  const [saleSheetRemarks, setSaleSheetRemarks] = useState('');

  // Boss Approval
  const [bossOverridePrice, setBossOverridePrice] = useState('');
  const [bossRemarks, setBossRemarks] = useState('');

  // Sales Review
  const [salesDecision, setSalesDecision] = useState<'ACCEPTED' | 'OBJECTION'>('ACCEPTED');
  const [salesForm, setSalesForm] = useState({
    market_analysis: '',
    expected_l1_price: '',
    competitor_info: '',
    expected_winning_price: '',
    proposed_selling_price: '',
    objection_reason: '',
    remarks: '',
  });

  // Preparation & Submission
  const [newTaskName, setNewTaskName] = useState('');
  const [newTaskMandatory, setNewTaskMandatory] = useState(true);
  const [prepExceptionReason, setPrepExceptionReason] = useState('');
  const [submitForm, setSubmitForm] = useState({
    submission_date: new Date().toISOString().slice(0, 10),
    submission_time: '15:00',
    acknowledgement_number: '',
    acknowledgement_doc_id: '',
    submission_remarks: '',
  });
  const [copiedWa, setCopiedWa] = useState(false);

  // Evaluation, L1 & Completion
  const [evalStatus, setEvalStatus] = useState<EvaluationStatus>('Technical Evaluation');
  const [evalRemarks, setEvalRemarks] = useState('');
  const [evalDocId, setEvalDocId] = useState('');
  const [resultForm, setResultForm] = useState({
    l1_status: 'Unknown',
    l1_party_name: '',
    l1_price: '',
    our_final_quoted_price: '',
    reverse_auction_details: '',
    awarded_company: '',
    awarded_value: '',
    result_outcome: 'Pending',
    result_remarks: '',
  });
  const [closingRemarks, setClosingRemarks] = useState('');
  const [postCloseReason, setPostCloseReason] = useState('');
  const [postCloseRemarks, setPostCloseRemarks] = useState('');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<TenderDetailPayload>(`/api/tenders/${tenderId}`);
      setData(res);

      // Sync default sub-forms cleanly
      setInquiryForm((prev) => ({
        ...prev,
        product: prev.product || res.tender.product_name,
        quantity: prev.quantity || String(res.tender.quantity),
        required_quotation_date: prev.required_quotation_date || res.tender.bid_end_date,
      }));
      setQuoteForm((prev) => ({
        ...prev,
        product: prev.product || res.tender.product_name,
        quantity: String(res.tender.quantity),
      }));

      const eMap: typeof eligEdits = {};
      res.eligibility.forEach((e) => {
        eMap[e.id] = {
          applicability: e.applicability,
          compliance_status: e.compliance_status,
          verification_status: e.verification_status,
          supporting_document_id: e.supporting_document_id,
          remarks: e.remarks || '',
        };
      });
      setEligEdits(eMap);

      if (res.result) {
        setResultForm({
          l1_status: res.result.l1_status,
          l1_party_name: res.result.l1_party_name || '',
          l1_price: res.result.l1_price !== null ? String(res.result.l1_price) : '',
          our_final_quoted_price:
            res.result.our_final_quoted_price !== null
              ? String(res.result.our_final_quoted_price)
              : res.tender.final_selling_price_with_tax
                ? String(res.tender.final_selling_price_with_tax)
                : '',
          reverse_auction_details: res.result.reverse_auction_details || '',
          awarded_company: res.result.awarded_company || '',
          awarded_value: res.result.awarded_value !== null ? String(res.result.awarded_value) : '',
          result_outcome: res.result.result_outcome,
          result_remarks: res.result.result_remarks || '',
        });
      } else if (res.tender.final_selling_price_with_tax) {
        setResultForm((prev) => ({
          ...prev,
          our_final_quoted_price: String(res.tender.final_selling_price_with_tax),
        }));
      }

      if (res.quotations && res.quotations.length > 0 && !selectedQuoteId) {
        const active = res.quotations.filter((q) => q.is_superseded === 0);
        if (active.length > 0) {
          const lowest = active.reduce((min, q) => (q.total_purchase_cost < min.total_purchase_cost ? q : min), active[0]);
          setSelectedQuoteId(String(lowest.id));
        }
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load tender dossier.');
    } finally {
      setLoading(false);
    }
  }, [tenderId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    apiRequest<{ oems: OemMaster[] }>('/api/oems').then((r) => setOemsMaster(r.oems)).catch(() => {});
    apiRequest<{ users: User[] }>('/api/users').then((r) => setUsers(r.users)).catch(() => {});
    apiRequest<{ items: MasterDataItem[] }>('/api/master-data?type=REJECTION_REASON')
      .then((r) => setRejectionReasons(r.items))
      .catch(() => {});
    apiRequest<{ items: MasterDataItem[] }>('/api/master-data?type=DOCUMENT_TYPE')
      .then((r) => setDocTypes(r.items))
      .catch(() => {});
  }, []);

  const runAction = async (fn: () => Promise<void>, successMessage: string) => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await fn();
      setFeedback(successMessage);
      await loadDetail();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    await runAction(async () => {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('tender_id', String(tenderId));
      fd.append('category', uploadCat);
      if (uploadExpiry) fd.append('expiry_date', uploadExpiry);
      fd.append('is_confidential', uploadConfidential ? '1' : '0');
      const token = getAuthToken();
      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed.');
      setUploadFile(null);
      setUploadExpiry('');
    }, 'Document uploaded and versioned securely.');
  };

  // Live financial preview for Sale Price Sheet
  const activeQuotations = useMemo(
    () => (data?.quotations || []).filter((q) => q.is_superseded === 0),
    [data?.quotations]
  );

  const selectedQuoteObj = useMemo(
    () => activeQuotations.find((q) => String(q.id) === selectedQuoteId) || null,
    [activeQuotations, selectedQuoteId]
  );

  const saleSheetCalc = useMemo(() => {
    const cost = selectedQuoteObj ? selectedQuoteObj.total_purchase_cost : 0;
    const sell = Number(proposedSellingPrice) || 0;
    const taxPct = Number(saleTaxPct) || 0;
    const profit = sell - cost;
    const grossMarginPct = sell > 0 ? (profit / sell) * 100 : 0;
    const markupPct = cost > 0 ? (profit / cost) * 100 : 0;
    const taxAmt = (sell * taxPct) / 100;
    const finalPrice = sell + taxAmt;
    return { cost, sell, profit, grossMarginPct, markupPct, taxAmt, finalPrice };
  }, [selectedQuoteObj, proposedSellingPrice, saleTaxPct]);

  // Quote live calculation preview
  const quoteCalc = useMemo(() => {
    const qty = Number(quoteForm.quantity) || 0;
    const unit = Number(quoteForm.unit_price) || 0;
    const basic = qty * unit;
    const gst = (basic * (Number(quoteForm.gst_pct) || 0)) / 100;
    const total =
      basic +
      gst +
      (Number(quoteForm.freight) || 0) +
      (Number(quoteForm.installation_charges) || 0) +
      (Number(quoteForm.additional_charges) || 0);
    return { basic, gst, total };
  }, [quoteForm]);

  if (loading && !data) {
    return <div className="p-8 text-sm text-slate-500">Loading tender dossier...</div>;
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" /> Back to Register
        </button>
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-5 text-sm">{error || 'Not found.'}</div>
      </div>
    );
  }

  const t = data.tender;
  const daysLeft = getDaysRemaining(t.bid_end_date);
  const isLocked = t.is_completed === 1;
  const isNoGo = t.go_nogo_decision === 'NO_GO' || t.stage === 'NO_GO_CLOSED';
  const latestSheet = data.salePriceSheets[0] || null;

  // WhatsApp prefilled message for Stage 12
  const whatsappText = data.submission
    ? [
        `*SONI GROUP — GeM BID SUBMITTED*`,
        `Tender ID: ${t.internal_tender_id}`,
        `GeM Bid No: ${t.gem_bid_number}`,
        `Title: ${t.title}`,
        `Product: ${t.product_name}`,
        `Quantity: ${t.quantity}`,
        `Department: ${t.department_org}`,
        `Submission Date: ${data.submission.submission_date} ${data.submission.submission_time}`,
        `Ack Number: ${data.submission.acknowledgement_number}`,
        `Final Selling Price: ${t.final_selling_price_with_tax ? formatINR(t.final_selling_price_with_tax) : formatINR(t.final_selling_price)}`,
        `Status: ${t.status}`,
      ].join('\n')
    : '';

  const tabs: { id: DetailTab; label: string }[] = [
    { id: 'overview', label: 'Overview & Docs' },
    { id: 'eligibility', label: 'Eligibility & Go/No-Go' },
    { id: 'oem', label: 'OEM Coordination' },
    { id: 'purchase', label: 'Purchase & Quotes' },
    { id: 'comparative', label: 'Verify, Sheet & Boss' },
    { id: 'sales', label: 'Sales Review' },
    { id: 'preparation', label: 'Prep & Submission' },
    { id: 'evaluation', label: 'Evaluation & L1' },
    { id: 'timeline', label: 'Audit Timeline' },
  ];

  return (
    <div className="space-y-5">
      {/* Top Bar Summary */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Tender Register</span>
          </button>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-mono font-semibold text-blue-700">{t.internal_tender_id}</span>
            <span>·</span>
            <span className="font-mono text-slate-700">{t.gem_bid_number}</span>
            <span>·</span>
            <span>{t.category}</span>
            {t.is_completed === 1 && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                  <Lock className="h-3 w-3" /> Process Locked
                </span>
              </>
            )}
          </div>
          <h1 className="text-lg font-bold text-slate-900 max-w-4xl">{t.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-4 bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs">
          <div>
            <div className="text-slate-400">Est. Value</div>
            <div className="font-mono font-bold text-slate-900 tabular-nums">{formatINR(t.estimated_value)}</div>
          </div>
          <div className="h-7 w-px bg-slate-200" />
          <div>
            <div className="text-slate-400">Bid Deadline</div>
            <div className="font-mono font-semibold text-slate-900 tabular-nums">
              {formatShortDate(t.bid_end_date)}{' '}
              {!isLocked && daysLeft !== null && (
                <span className={daysLeft < 0 ? 'text-red-600' : daysLeft <= 3 ? 'text-amber-700' : 'text-slate-500'}>
                  ({daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d`})
                </span>
              )}
            </div>
          </div>
          <div className="h-7 w-px bg-slate-200" />
          <div>
            <div className="text-slate-400">Current Status</div>
            <div className={`font-semibold ${isNoGo ? 'text-red-700' : 'text-blue-700'}`}>
              {STAGE_LABELS[t.stage] || t.status}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-xs rounded-xl px-4 py-3 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {feedback && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl px-4 py-3 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Visual Workflow Lifecycle */}
      <WorkflowTracker
        currentStage={t.stage}
        goNoGoDecision={t.go_nogo_decision}
        noGoReason={t.no_go_reason}
        onSelectStage={(s) => {
          if (s === 'ELIGIBILITY_REVIEW' || s === 'GO_NOGO_DECISION') setTab('eligibility');
          else if (s === 'OEM_COORDINATION') setTab('oem');
          else if (s === 'PURCHASE_INQUIRY' || s === 'QUOTATION_COLLECTION') setTab('purchase');
          else if (s === 'PRICING_VERIFICATION_SE' || s === 'PRICING_VERIFICATION_PM' || s === 'COMPARATIVE_AND_SALE_PRICE' || s === 'BOSS_APPROVAL') setTab('comparative');
          else if (s === 'SALES_REVIEW') setTab('sales');
          else if (s === 'TENDER_PREPARATION' || s === 'SUBMITTED') setTab('preparation');
          else if (s === 'EVALUATION' || s === 'PROCESS_COMPLETED') setTab('evaluation');
          else setTab('overview');
        }}
      />

      {/* Section Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-1 overflow-x-auto">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              tab === item.id
                ? 'border-blue-700 text-blue-700 font-semibold'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & DOCUMENTS */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Tender Specification &amp; Metadata</h2>
              {!isLocked && hasPerm(session, 'tender:edit') && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTender(!editingTender);
                    setTenderEditForm({
                      title: t.title,
                      product_name: t.product_name,
                      quantity: String(t.quantity),
                      department_org: t.department_org,
                      estimated_value: String(t.estimated_value),
                      emd_amount: String(t.emd_amount),
                      tender_fee: String(t.tender_fee),
                      delivery_location: t.delivery_location,
                      consignee_details: t.consignee_details,
                      bid_end_date: t.bid_end_date,
                      gem_url: t.gem_url,
                      assigned_executive_id: t.assigned_executive_id ? String(t.assigned_executive_id) : '',
                      assigned_sales_id: t.assigned_sales_id ? String(t.assigned_sales_id) : '',
                      remarks: t.remarks || '',
                    });
                  }}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  {editingTender ? 'Cancel Edit' : 'Edit Details'}
                </button>
              )}
            </div>

            {editingTender ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-600 mb-1">Title</label>
                    <input
                      value={tenderEditForm.title || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, title: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Product / Item Name</label>
                    <input
                      value={tenderEditForm.product_name || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, product_name: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Estimated Value (INR)</label>
                    <input
                      type="number"
                      value={tenderEditForm.estimated_value || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, estimated_value: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Bid End Date</label>
                    <input
                      type="date"
                      value={tenderEditForm.bid_end_date || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, bid_end_date: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Assigned Executive</label>
                    <select
                      value={tenderEditForm.assigned_executive_id || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, assigned_executive_id: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      {users
                        .filter((u) => ['EXECUTIVE', 'SENIOR_EXECUTIVE', 'ADMIN'].includes(u.role))
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Assigned Sales Individual</label>
                    <select
                      value={tenderEditForm.assigned_sales_id || ''}
                      onChange={(e) => setTenderEditForm({ ...tenderEditForm, assigned_sales_id: e.target.value })}
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Any Sales Team Member</option>
                      {users
                        .filter((u) => u.role === 'SALES_INDIVIDUAL')
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Remarks</label>
                  <textarea
                    rows={2}
                    value={tenderEditForm.remarks || ''}
                    onChange={(e) => setTenderEditForm({ ...tenderEditForm, remarks: e.target.value })}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      await apiRequest(`/api/tenders/${tenderId}`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          ...tenderEditForm,
                          quantity: Number(tenderEditForm.quantity) || t.quantity,
                          estimated_value: Number(tenderEditForm.estimated_value) || 0,
                          assigned_executive_id: tenderEditForm.assigned_executive_id ? Number(tenderEditForm.assigned_executive_id) : null,
                          assigned_sales_id: tenderEditForm.assigned_sales_id ? Number(tenderEditForm.assigned_sales_id) : null,
                        }),
                      });
                      setEditingTender(false);
                    }, 'Tender details updated.')
                  }
                  className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg"
                >
                  Save Changes
                </button>
              </div>
            ) : (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div>
                  <dt className="text-slate-400">Product / Item</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{t.product_name} (Qty: {t.quantity})</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Department / Organization</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{t.department_org}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Delivery Location</dt>
                  <dd className="text-slate-800 mt-0.5">{t.delivery_location || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Consignee Details</dt>
                  <dd className="text-slate-800 mt-0.5">{t.consignee_details || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">EMD / Tender Fee</dt>
                  <dd className="font-mono text-slate-800 mt-0.5">
                    {formatINR(t.emd_amount)} / {formatINR(t.tender_fee)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Key Dates</dt>
                  <dd className="font-mono text-slate-800 mt-0.5">
                    Start: {formatShortDate(t.bid_start_date)} · Tech Open: {formatShortDate(t.technical_opening_date)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Assigned Executive &amp; Sales</dt>
                  <dd className="text-slate-800 mt-0.5">
                    {t.assigned_executive_name || 'Unassigned'} · Sales: {t.assigned_sales_name || 'Open Pool'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">GeM Portal Link</dt>
                  <dd className="mt-0.5">
                    {t.gem_url ? (
                      <a
                        href={t.gem_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                      >
                        <span>Open GeM Bid</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-slate-400">Remarks</dt>
                  <dd className="text-slate-700 mt-0.5">{t.remarks || '—'}</dd>
                </div>
              </dl>
            )}
          </div>

          {/* Secure Document Repository for this Tender */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Tender Document Vault</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Versioned, permission-checked documents. Confidential pricing files are restricted.
              </p>
            </div>

            {hasPerm(session, 'documents:upload') && (
              <form onSubmit={handleUploadDoc} className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={uploadCat}
                    onChange={(e) => setUploadCat(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {docTypes.map((dt) => (
                      <option key={dt.id} value={dt.value}>
                        {dt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    title="Optional Expiry Date"
                    value={uploadExpiry}
                    onChange={(e) => setUploadExpiry(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  />
                </div>
                <input
                  type="file"
                  required
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-300 file:bg-white"
                />
                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uploadConfidential}
                      onChange={(e) => setUploadConfidential(e.target.checked)}
                    />
                    <span>Confidential commercial doc</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busy || !uploadFile}
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-700 text-white font-semibold rounded-md disabled:opacity-50"
                  >
                    <Upload className="h-3 w-3" /> Upload
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {data.documents.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No documents uploaded for this tender yet.</p>
              ) : (
                data.documents.map((doc) => (
                  <div key={doc.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 truncate flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{doc.original_name}</span>
                        <span className="font-mono text-[10px] text-slate-500">v{doc.version}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {doc.category} · {doc.uploaded_by_name} · {formatShortDate(doc.created_at)}
                        {doc.is_confidential === 1 ? ' · Confidential' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadAuthorizedFile(`/api/documents/${doc.id}/download`, doc.original_name)}
                      className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-slate-100 rounded-md shrink-0"
                      title="Secure Download"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ELIGIBILITY & GO / NO-GO */}
      {tab === 'eligibility' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Stage 2: Eligibility Analysis Checklist</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Evaluate each GeM eligibility requirement. Completion: <strong className="font-mono text-slate-900">{t.eligibility_pct}%</strong>
                </p>
              </div>
              <div className="w-48 h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-600 transition-all" style={{ width: `${t.eligibility_pct}%` }} />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Requirement</th>
                    <th className="py-2.5 px-3">Applicability</th>
                    <th className="py-2.5 px-3">Compliance</th>
                    <th className="py-2.5 px-3">Verification</th>
                    <th className="py-2.5 px-3">Supporting Doc</th>
                    <th className="py-2.5 px-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.eligibility.map((item) => {
                    const ed = eligEdits[item.id] || {
                      applicability: item.applicability,
                      compliance_status: item.compliance_status,
                      verification_status: item.verification_status,
                      supporting_document_id: item.supporting_document_id,
                      remarks: item.remarks || '',
                    };
                    return (
                      <tr key={item.id}>
                        <td className="py-2.5 px-3 min-w-[220px]">
                          <div className="font-medium text-slate-900">{item.requirement}</div>
                          <div className="text-[11px] text-slate-400">{item.category}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={isLocked}
                            value={ed.applicability}
                            onChange={(e) =>
                              setEligEdits({
                                ...eligEdits,
                                [item.id]: { ...ed, applicability: e.target.value as 'Applicable' | 'Not Applicable' },
                              })
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="Applicable">Applicable</option>
                            <option value="Not Applicable">Not Applicable</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={isLocked}
                            value={ed.compliance_status}
                            onChange={(e) =>
                              setEligEdits({
                                ...eligEdits,
                                [item.id]: { ...ed, compliance_status: e.target.value as 'Compliant' | 'Non-Compliant' | 'Pending' },
                              })
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="Pending">Pending</option>
                            <option value="Compliant">Compliant</option>
                            <option value="Non-Compliant">Non-Compliant</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={isLocked}
                            value={ed.verification_status}
                            onChange={(e) =>
                              setEligEdits({
                                ...eligEdits,
                                [item.id]: { ...ed, verification_status: e.target.value as 'Pending' | 'Verified' | 'Flagged' },
                              })
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="Pending">Pending</option>
                            <option value="Verified">Verified</option>
                            <option value="Flagged">Flagged</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            disabled={isLocked}
                            value={ed.supporting_document_id || ''}
                            onChange={(e) =>
                              setEligEdits({
                                ...eligEdits,
                                [item.id]: { ...ed, supporting_document_id: e.target.value ? Number(e.target.value) : null },
                              })
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white max-w-[150px]"
                          >
                            <option value="">None</option>
                            {data.documents.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.original_name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            disabled={isLocked}
                            type="text"
                            value={ed.remarks}
                            onChange={(e) =>
                              setEligEdits({ ...eligEdits, [item.id]: { ...ed, remarks: e.target.value } })
                            }
                            placeholder="Notes..."
                            className="w-full min-w-[140px] px-2 py-1 border border-slate-300 rounded"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {!isLocked && hasPerm(session, 'eligibility:manage') && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newEligReq}
                    onChange={(e) => setNewEligReq(e.target.value)}
                    placeholder="Add custom tender-specific condition..."
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg w-64"
                  />
                  <select
                    value={newEligCat}
                    onChange={(e) => setNewEligCat(e.target.value)}
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Technical">Technical</option>
                    <option value="Financial">Financial</option>
                    <option value="Compliance">Compliance</option>
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    runAction(async () => {
                      const items = Object.entries(eligEdits).map(([id, val]) => ({ id: Number(id), ...val }));
                      await apiRequest(`/api/tenders/${tenderId}/eligibility`, {
                        method: 'PUT',
                        body: JSON.stringify({
                          items,
                          newItem: newEligReq.trim() ? { requirement: newEligReq.trim(), category: newEligCat } : undefined,
                        }),
                      });
                      setNewEligReq('');
                    }, 'Eligibility checklist saved.')
                  }
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
                >
                  Save Eligibility Evaluation
                </button>
              </div>
            )}
          </div>

          {/* Stage 3: Go / No-Go Decision */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Stage 3: Go / No-Go Decision</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Current Decision: <strong className={t.go_nogo_decision === 'NO_GO' ? 'text-red-700' : t.go_nogo_decision === 'GO' ? 'text-emerald-700' : 'text-slate-700'}>{t.go_nogo_decision}</strong>
                </p>
              </div>
            </div>

            {!isLocked && hasPerm(session, 'gonogo:decide') && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Decision</label>
                  <select
                    value={goDecision}
                    onChange={(e) => setGoDecision(e.target.value as 'GO' | 'NO_GO')}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="GO">GO — Proceed to OEM Coordination</option>
                    <option value="NO_GO">NO-GO — Close Tender Permanently</option>
                  </select>
                </div>
                {goDecision === 'NO_GO' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Mandatory No-Go Reason *</label>
                    <select
                      value={noGoReason}
                      onChange={(e) => setNoGoReason(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select rejection reason...</option>
                      {rejectionReasons.map((r) => (
                        <option key={r.id} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className={goDecision === 'GO' ? 'md:col-span-2' : ''}>
                  <label className="block font-medium text-slate-700 mb-1">Decision Remarks</label>
                  <input
                    type="text"
                    value={goRemarks}
                    onChange={(e) => setGoRemarks(e.target.value)}
                    placeholder="Supporting rationale..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await apiRequest(`/api/tenders/${tenderId}/go-nogo`, {
                          method: 'POST',
                          body: JSON.stringify({ decision: goDecision, reason: noGoReason, remarks: goRemarks }),
                        });
                      }, `Tender marked ${goDecision}.`)
                    }
                    className={`px-4 py-2 font-semibold text-white rounded-lg ${
                      goDecision === 'NO_GO' ? 'bg-red-700 hover:bg-red-800' : 'bg-emerald-700 hover:bg-emerald-800'
                    }`}
                  >
                    Record {goDecision} Decision
                  </button>
                </div>
              </div>
            )}

            {data.goNoGoHistory.length > 0 && (
              <div className="divide-y divide-slate-100 text-xs">
                {data.goNoGoHistory.map((h) => (
                  <div key={h.id} className="py-2 flex items-center justify-between">
                    <div>
                      <span className={`font-semibold ${h.decision === 'NO_GO' ? 'text-red-700' : 'text-emerald-700'}`}>
                        {h.decision}
                      </span>
                      {h.reason && <span className="text-slate-700"> · {h.reason}</span>}
                      {h.remarks && <span className="text-slate-500"> — {h.remarks}</span>}
                    </div>
                    <span className="text-slate-400 font-mono">
                      {h.decided_by_name} · {formatShortDate(h.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: OEM COORDINATION */}
      {tab === 'oem' && (
        <div className="space-y-6">
          {isNoGo || t.go_nogo_decision !== 'GO' ? (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-5 text-xs">
              OEM Coordination is available only after a tender is marked <strong>GO</strong>.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Attach OEMs */}
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-slate-900">Linked OEMs for this Tender</h2>
                  {!isLocked && hasPerm(session, 'oem:manage') && (
                    <div className="flex gap-2 text-xs">
                      <select
                        value={linkOemId}
                        onChange={(e) => setLinkOemId(e.target.value)}
                        className="flex-1 px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">Select OEM from Master...</option>
                        {oemsMaster.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.oem_name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busy || !linkOemId}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/oems`, {
                              method: 'POST',
                              body: JSON.stringify({ oem_id: Number(linkOemId), notes: linkOemNotes }),
                            });
                            setLinkOemId('');
                            setLinkOemNotes('');
                          }, 'OEM linked to tender.')
                        }
                        className="px-3 py-2 bg-blue-700 text-white font-semibold rounded-lg disabled:opacity-50 whitespace-nowrap"
                      >
                        Link OEM
                      </button>
                    </div>
                  )}

                  <div className="divide-y divide-slate-100 text-xs">
                    {data.oems.length === 0 ? (
                      <p className="text-slate-500 py-4">No OEMs linked yet.</p>
                    ) : (
                      data.oems.map((o) => (
                        <div key={o.id} className="py-2.5">
                          <div className="font-semibold text-slate-900">{o.oem_name}</div>
                          <div className="text-slate-500 mt-0.5">
                            {o.contact_person} · {o.email} · {o.phone}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            Auth Valid Until: {formatShortDate(o.authorization_validity)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Request & Track OEM Documents */}
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-slate-900">OEM Document Tracking &amp; Reminders</h2>
                  {!isLocked && hasPerm(session, 'oem:manage') && data.oems.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
                      <select
                        value={oemDocForm.oem_id}
                        onChange={(e) => setOemDocForm({ ...oemDocForm, oem_id: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="">Select OEM *</option>
                        {data.oems.map((o) => (
                          <option key={o.oem_id} value={o.oem_id}>
                            {o.oem_name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={oemDocForm.doc_type}
                        onChange={(e) => setOemDocForm({ ...oemDocForm, doc_type: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="OEM Authorization Letter">OEM Authorization Letter</option>
                        <option value="Technical Datasheets">Technical Datasheets</option>
                        <option value="Product Specifications">Product Specifications</option>
                        <option value="Compliance Certificates">Compliance Certificates</option>
                        <option value="Warranty Documents">Warranty Documents</option>
                        <option value="Other Required Documents">Other Required Documents</option>
                      </select>
                      <input
                        type="text"
                        placeholder="Document Name *"
                        value={oemDocForm.document_name}
                        onChange={(e) => setOemDocForm({ ...oemDocForm, document_name: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="date"
                        title="Expected Date"
                        value={oemDocForm.expected_date}
                        onChange={(e) => setOemDocForm({ ...oemDocForm, expected_date: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="date"
                        title="Expiry Date"
                        value={oemDocForm.expiry_date}
                        onChange={(e) => setOemDocForm({ ...oemDocForm, expiry_date: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy || !oemDocForm.oem_id || !oemDocForm.document_name}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/oem-docs`, {
                              method: 'POST',
                              body: JSON.stringify(oemDocForm),
                            });
                            setOemDocForm({ ...oemDocForm, document_name: '', remarks: '' });
                          }, 'OEM document request tracked.')
                        }
                        className="px-3 py-1.5 bg-blue-700 text-white font-semibold rounded-md disabled:opacity-50"
                      >
                        + Track Request
                      </button>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                          <th className="py-2 pr-3">Document &amp; OEM</th>
                          <th className="py-2 pr-3">Expected / Expiry</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Attachment</th>
                          <th className="py-2 text-right">Follow-Up</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.oemDocs.map((d) => (
                          <tr key={d.id}>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-900">{d.document_name}</div>
                              <div className="text-[11px] text-slate-500">{d.oem_name} · {d.doc_type}</div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                              <div>Exp: {formatShortDate(d.expected_date)}</div>
                              {d.expiry_date && <div>Valid: {formatShortDate(d.expiry_date)}</div>}
                            </td>
                            <td className="py-2.5 pr-3">
                              <select
                                disabled={isLocked}
                                value={d.status}
                                onChange={(e) =>
                                  runAction(async () => {
                                    await apiRequest(`/api/tenders/${tenderId}/oem-docs/${d.id}`, {
                                      method: 'PUT',
                                      body: JSON.stringify({ status: e.target.value }),
                                    });
                                  }, 'OEM document status updated.')
                                }
                                className="px-2 py-1 border border-slate-300 rounded bg-white"
                              >
                                <option value="Requested">Requested</option>
                                <option value="Pending">Pending</option>
                                <option value="Received">Received</option>
                                <option value="Expired">Expired</option>
                                <option value="Waived">Waived</option>
                              </select>
                            </td>
                            <td className="py-2.5 pr-3">
                              <select
                                disabled={isLocked}
                                value={d.document_id || ''}
                                onChange={(e) =>
                                  runAction(async () => {
                                    await apiRequest(`/api/tenders/${tenderId}/oem-docs/${d.id}`, {
                                      method: 'PUT',
                                      body: JSON.stringify({ document_id: e.target.value ? Number(e.target.value) : null }),
                                    });
                                  }, 'Document linked.')
                                }
                                className="px-2 py-1 border border-slate-300 rounded bg-white max-w-[130px]"
                              >
                                <option value="">Attach Vault Doc...</option>
                                {data.documents.map((doc) => (
                                  <option key={doc.id} value={doc.id}>
                                    {doc.original_name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2.5 text-right">
                              {d.status !== 'Received' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    runAction(async () => {
                                      await apiRequest(`/api/tenders/${tenderId}/oem-docs/${d.id}/remind`, { method: 'POST' });
                                    }, 'Follow-up reminder logged and dispatched.')
                                  }
                                  className="inline-flex items-center gap-1 text-amber-700 hover:underline font-medium"
                                >
                                  <BellRing className="h-3.5 w-3.5" /> Remind
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* OEM Exception Approval */}
              {!isLocked && t.oem_exception_approved !== 1 && hasPerm(session, 'oem:exception') && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">Authorized OEM Coordination Exception</div>
                    <div className="text-slate-500">
                      Allows submitting Purchase Inquiry even if an OEM document is still awaiting final receipt.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Exception justification..."
                      value={oemExceptionReason}
                      onChange={(e) => setOemExceptionReason(e.target.value)}
                      className="px-3 py-1.5 border border-slate-300 rounded-lg w-64"
                    />
                    <button
                      type="button"
                      disabled={busy || !oemExceptionReason.trim()}
                      onClick={() =>
                        runAction(async () => {
                          await apiRequest(`/api/tenders/${tenderId}/oem-exception`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: oemExceptionReason }),
                          });
                        }, 'OEM coordination exception recorded.')
                      }
                      className="px-3 py-1.5 bg-slate-900 text-white font-semibold rounded-lg disabled:opacity-50"
                    >
                      Approve Exception
                    </button>
                  </div>
                </div>
              )}
              {t.oem_exception_approved === 1 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs text-emerald-900">
                  <strong>OEM Exception Approved:</strong> {t.oem_exception_reason}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: PURCHASE INQUIRY & OEM QUOTATIONS */}
      {tab === 'purchase' && (
        <div className="space-y-6">
          {!data.confidentialAllowed ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <ShieldAlert className="h-7 w-7 text-slate-400 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900">Confidential Purchase &amp; Cost Data Restricted</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                OEM quotations, purchase costs, and vendor pricing schedules are restricted to Purchase, Senior Executive, and Management roles.
              </p>
            </div>
          ) : (
            <>
              {/* Stage 5: Purchase Inquiry */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">Stage 5: Purchase Pricing Inquiry &amp; Assignment</h2>
                {!data.inquiry ? (
                  hasPerm(session, 'inquiry:create') && !isNoGo && !isLocked ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <input
                        placeholder="Product"
                        value={inquiryForm.product}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, product: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        placeholder="Quantity"
                        value={inquiryForm.quantity}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, quantity: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                      />
                      <input
                        type="date"
                        title="Required Quotation Date"
                        value={inquiryForm.required_quotation_date}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, required_quotation_date: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <input
                        placeholder="OEM Details"
                        value={inquiryForm.oem_details}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, oem_details: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <select
                        value={inquiryForm.priority}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, priority: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Low">Priority: Low</option>
                        <option value="Medium">Priority: Medium</option>
                        <option value="High">Priority: High</option>
                        <option value="Urgent">Priority: Urgent</option>
                      </select>
                      <input
                        placeholder="Technical Requirements / Remarks"
                        value={inquiryForm.technical_requirements}
                        onChange={(e) => setInquiryForm({ ...inquiryForm, technical_requirements: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <div className="sm:col-span-3 flex justify-end">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/purchase-inquiry`, {
                                method: 'POST',
                                body: JSON.stringify(inquiryForm),
                              });
                            }, 'Purchase inquiry submitted to Purchase Manager.')
                          }
                          className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg"
                        >
                          Submit Purchase Inquiry
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">Purchase inquiry has not been submitted yet.</p>
                  )
                ) : (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                      <div>
                        <span className="text-slate-400 block">Status</span>
                        <strong className="text-slate-900">{data.inquiry.status}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Priority / Required By</span>
                        <strong className="font-mono text-slate-900">
                          {data.inquiry.priority} · {formatShortDate(data.inquiry.required_quotation_date)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Assigned Purchase Exec</span>
                        <strong className="text-slate-900">
                          {data.inquiry.assigned_purchase_exec_name || 'Pending Assignment'}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Submitted By</span>
                        <span className="text-slate-800">{data.inquiry.submitted_by_name}</span>
                      </div>
                    </div>

                    {!isLocked && hasPerm(session, 'inquiry:assign') && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <select
                          value={assignExecId}
                          onChange={(e) => setAssignExecId(e.target.value)}
                          className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">Select Purchase Executive...</option>
                          {users
                            .filter((u) => ['PURCHASE_EXECUTIVE', 'PURCHASE_MANAGER'].includes(u.role))
                            .map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                        </select>
                        <input
                          type="date"
                          title="Expected Completion Date"
                          value={assignExpectedDate}
                          onChange={(e) => setAssignExpectedDate(e.target.value)}
                          className="px-3 py-2 border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={busy || !assignExecId}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/purchase-inquiry/assign`, {
                                method: 'POST',
                                body: JSON.stringify({
                                  assigned_purchase_exec_id: Number(assignExecId),
                                  expected_completion_date: assignExpectedDate,
                                }),
                              });
                            }, 'Purchase Executive assigned.')
                          }
                          className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          {data.inquiry.assigned_purchase_exec_id ? 'Reassign Purchase Exec' : 'Assign Purchase Exec'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Stage 6: OEM Quotations */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Stage 6: OEM Quotation Collection (Append-Only History)</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Revising a quotation creates a new revision without overwriting previously submitted quotes.
                    </p>
                  </div>
                </div>

                {!isLocked && hasPerm(session, 'quotation:manage') && data.inquiry && (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
                    <div className="font-semibold text-slate-800">
                      {revisingQuoteId ? `Creating Revision for Quote #${revisingQuoteId}` : 'Add OEM Quotation'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <select
                        value={quoteForm.oem_id}
                        onChange={(e) => {
                          const selected = oemsMaster.find((o) => String(o.id) === e.target.value);
                          setQuoteForm({
                            ...quoteForm,
                            oem_id: e.target.value,
                            oem_name: selected ? selected.oem_name : quoteForm.oem_name,
                          });
                        }}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="">Select OEM or type below...</option>
                        {oemsMaster.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.oem_name}
                          </option>
                        ))}
                      </select>
                      <input
                        placeholder="OEM Name *"
                        value={quoteForm.oem_name}
                        onChange={(e) => setQuoteForm({ ...quoteForm, oem_name: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        placeholder="Product / Model"
                        value={quoteForm.product}
                        onChange={(e) => setQuoteForm({ ...quoteForm, product: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="number"
                        placeholder="Quantity *"
                        value={quoteForm.quantity}
                        onChange={(e) => setQuoteForm({ ...quoteForm, quantity: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        type="number"
                        placeholder="Unit Price (INR) *"
                        value={quoteForm.unit_price}
                        onChange={(e) => setQuoteForm({ ...quoteForm, unit_price: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        type="number"
                        placeholder="GST %"
                        value={quoteForm.gst_pct}
                        onChange={(e) => setQuoteForm({ ...quoteForm, gst_pct: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        type="number"
                        placeholder="Freight (INR)"
                        value={quoteForm.freight}
                        onChange={(e) => setQuoteForm({ ...quoteForm, freight: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        type="number"
                        placeholder="Installation Charges"
                        value={quoteForm.installation_charges}
                        onChange={(e) => setQuoteForm({ ...quoteForm, installation_charges: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        type="number"
                        placeholder="Additional Charges"
                        value={quoteForm.additional_charges}
                        onChange={(e) => setQuoteForm({ ...quoteForm, additional_charges: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                      />
                      <input
                        placeholder="Warranty"
                        value={quoteForm.warranty}
                        onChange={(e) => setQuoteForm({ ...quoteForm, warranty: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        placeholder="Delivery Period"
                        value={quoteForm.delivery_period}
                        onChange={(e) => setQuoteForm({ ...quoteForm, delivery_period: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        placeholder="Payment Terms"
                        value={quoteForm.payment_terms}
                        onChange={(e) => setQuoteForm({ ...quoteForm, payment_terms: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        placeholder="Quotation Validity"
                        value={quoteForm.quotation_validity}
                        onChange={(e) => setQuoteForm({ ...quoteForm, quotation_validity: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                      <select
                        value={quoteForm.document_id}
                        onChange={(e) => setQuoteForm({ ...quoteForm, document_id: e.target.value })}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      >
                        <option value="">Attach Quote PDF...</option>
                        {data.documents.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.original_name}
                          </option>
                        ))}
                      </select>
                      <input
                        placeholder="Remarks"
                        value={quoteForm.remarks}
                        onChange={(e) => setQuoteForm({ ...quoteForm, remarks: e.target.value })}
                        className="sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                      <div className="font-mono text-slate-700">
                        Basic: {formatINR(quoteCalc.basic)} · GST: {formatINR(quoteCalc.gst)} ·{' '}
                        <strong className="text-slate-900">Total Purchase Cost: {formatINR(quoteCalc.total)}</strong>
                      </div>
                      <div className="flex gap-2">
                        {revisingQuoteId && (
                          <button
                            type="button"
                            onClick={() => setRevisingQuoteId(null)}
                            className="px-3 py-1.5 border border-slate-300 rounded-md bg-white"
                          >
                            Cancel Revision
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy || !quoteForm.oem_name || !quoteForm.unit_price}
                          onClick={() =>
                            runAction(async () => {
                              if (revisingQuoteId) {
                                await apiRequest(`/api/tenders/${tenderId}/quotations/${revisingQuoteId}`, {
                                  method: 'PUT',
                                  body: JSON.stringify(quoteForm),
                                });
                                setRevisingQuoteId(null);
                              } else {
                                await apiRequest(`/api/tenders/${tenderId}/quotations`, {
                                  method: 'POST',
                                  body: JSON.stringify(quoteForm),
                                });
                              }
                              setQuoteForm({ ...quoteForm, unit_price: '', remarks: '' });
                            }, revisingQuoteId ? 'New quotation revision saved.' : 'OEM quotation added.')
                          }
                          className="px-4 py-1.5 bg-blue-700 text-white font-semibold rounded-md disabled:opacity-50"
                        >
                          {revisingQuoteId ? 'Save Revision' : '+ Save Quotation'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3">OEM &amp; Product</th>
                        <th className="py-2.5 px-3 text-right">Qty × Unit</th>
                        <th className="py-2.5 px-3 text-right">GST</th>
                        <th className="py-2.5 px-3 text-right">Freight / Inst / Addl</th>
                        <th className="py-2.5 px-3 text-right">Total Purchase Cost</th>
                        <th className="py-2.5 px-3">Terms &amp; Rev</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data.quotations || []).map((q: OemQuotation) => (
                        <tr key={q.id} className={q.is_superseded ? 'opacity-50 bg-slate-50' : ''}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{q.oem_name}</div>
                            <div className="text-[11px] text-slate-500">{q.product}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {q.quantity} × {formatINR(q.unit_price)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {q.gst_pct}% ({formatINR(q.gst_amount)})
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {formatINR(q.freight + q.installation_charges + q.additional_charges)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                            {formatINR(q.total_purchase_cost)}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600">
                            <div>{q.delivery_period} · {q.warranty}</div>
                            <div className="font-mono">
                              Rev {q.revision_no} {q.is_superseded ? '(Superseded)' : '(Active)'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {!q.is_superseded && !isLocked && hasPerm(session, 'quotation:manage') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevisingQuoteId(q.id);
                                  setQuoteForm({
                                    oem_id: q.oem_id ? String(q.oem_id) : '',
                                    oem_name: q.oem_name,
                                    product: q.product,
                                    quantity: String(q.quantity),
                                    unit_price: String(q.unit_price),
                                    gst_pct: String(q.gst_pct),
                                    freight: String(q.freight),
                                    installation_charges: String(q.installation_charges),
                                    additional_charges: String(q.additional_charges),
                                    warranty: q.warranty,
                                    delivery_period: q.delivery_period,
                                    payment_terms: q.payment_terms,
                                    quotation_validity: q.quotation_validity,
                                    document_id: q.document_id ? String(q.document_id) : '',
                                    remarks: q.remarks,
                                  });
                                }}
                                className="text-blue-700 hover:underline font-medium"
                              >
                                Revise
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {!isLocked &&
                  t.stage === 'QUOTATION_COLLECTION' &&
                  activeQuotations.length > 0 &&
                  hasPerm(session, 'pricing:submit') && (
                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/pricing/submit-verification`, {
                              method: 'POST',
                              body: JSON.stringify({ remarks: 'Submitted active OEM quotations for Senior Executive verification.' }),
                            });
                          }, 'Quotations submitted to Senior Executive for verification.')
                        }
                        className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg"
                      >
                        Submit Pricing for Verification →
                      </button>
                    </div>
                  )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 5: PRICING VERIFICATION, COMPARATIVE SHEET, SALE PRICE SHEET & BOSS APPROVAL */}
      {tab === 'comparative' && (
        <div className="space-y-6">
          {!data.confidentialAllowed ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <ShieldAlert className="h-7 w-7 text-slate-400 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900">Confidential Cost &amp; Margin Analysis Restricted</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Comparative purchase costs, gross profit, and margin percentages are hidden for Sales roles. View your approved selling price in the Sales Review tab.
              </p>
            </div>
          ) : (
            <>
              {/* Stage 7: Verification Sequence */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  Stage 7: Pricing Verification Chain (Purchase Exec → Senior Exec → Purchase Manager)
                </h2>

                {!isLocked &&
                  t.stage === 'PRICING_VERIFICATION_SE' &&
                  hasPerm(session, 'pricing:verify_se') && (
                    <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 space-y-3 text-xs">
                      <div className="font-semibold text-blue-900">Senior Executive Verification Action Required</div>
                      <input
                        type="text"
                        value={verifyRemarks}
                        onChange={(e) => setVerifyRemarks(e.target.value)}
                        placeholder="Mandatory verification remarks (tax, freight, and doc check)..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy || !verifyRemarks.trim()}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/pricing/verify-se`, {
                                method: 'POST',
                                body: JSON.stringify({ action: 'Approved', remarks: verifyRemarks }),
                              });
                              setVerifyRemarks('');
                            }, 'Senior Executive verified pricing. Forwarded to Purchase Manager.')
                          }
                          className="px-4 py-2 bg-emerald-700 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          Approve &amp; Forward to PM
                        </button>
                        <button
                          type="button"
                          disabled={busy || !verifyRemarks.trim()}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/pricing/verify-se`, {
                                method: 'POST',
                                body: JSON.stringify({ action: 'Returned', remarks: verifyRemarks }),
                              });
                              setVerifyRemarks('');
                            }, 'Pricing returned to Purchase Executive.')
                          }
                          className="px-4 py-2 bg-red-700 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          Return to Purchase Exec
                        </button>
                      </div>
                    </div>
                  )}

                {!isLocked &&
                  t.stage === 'PRICING_VERIFICATION_PM' &&
                  hasPerm(session, 'pricing:verify_pm') && (
                    <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 space-y-3 text-xs">
                      <div className="font-semibold text-blue-900">Purchase Manager Commercial Viability Review</div>
                      <input
                        type="text"
                        value={verifyRemarks}
                        onChange={(e) => setVerifyRemarks(e.target.value)}
                        placeholder="Mandatory Purchase Manager review remarks..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy || !verifyRemarks.trim()}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/pricing/verify-pm`, {
                                method: 'POST',
                                body: JSON.stringify({ action: 'Approved', remarks: verifyRemarks }),
                              });
                              setVerifyRemarks('');
                            }, 'Purchase Manager approved pricing. Ready for Comparative & Sale Price Sheet.')
                          }
                          className="px-4 py-2 bg-emerald-700 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          Approve Pricing Verification
                        </button>
                        <button
                          type="button"
                          disabled={busy || !verifyRemarks.trim()}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/pricing/verify-pm`, {
                                method: 'POST',
                                body: JSON.stringify({ action: 'Returned', remarks: verifyRemarks }),
                              });
                              setVerifyRemarks('');
                            }, 'Pricing returned to Purchase Executive.')
                          }
                          className="px-4 py-2 bg-red-700 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          Return to Purchase Exec
                        </button>
                      </div>
                    </div>
                  )}

                <div className="divide-y divide-slate-100 text-xs">
                  {data.verifications.map((v) => (
                    <div key={v.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">{v.stage_level.replace(/_/g, ' ')}</span> ·{' '}
                        <span className={v.action === 'Returned' ? 'text-red-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                          {v.action}
                        </span>{' '}
                        (Rev {v.revision_no}) — <span className="text-slate-600">{v.remarks}</span>
                      </div>
                      <span className="text-slate-400 font-mono whitespace-nowrap">
                        {v.acted_by_name} · {formatShortDate(v.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Stage 8: Comparative Sheet & Proposed Sale Price Sheet */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <h2 className="text-sm font-semibold text-slate-900">Stage 8: OEM Comparative Statement &amp; Sale Price Sheet</h2>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3">OEM Name</th>
                        <th className="py-2 px-3 text-right">Unit Price</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                        <th className="py-2 px-3 text-right">GST</th>
                        <th className="py-2 px-3 text-right">Freight + Other</th>
                        <th className="py-2 px-3 text-right">Total Purchase Cost</th>
                        <th className="py-2 px-3">Warranty &amp; Delivery</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeQuotations.map((q) => {
                        const isLowest = activeQuotations.every((other) => q.total_purchase_cost <= other.total_purchase_cost);
                        return (
                          <tr key={q.id} className={isLowest ? 'bg-emerald-50/50' : ''}>
                            <td className="py-2.5 px-3 font-semibold text-slate-900">
                              {q.oem_name} {isLowest && <span className="text-emerald-700 text-[11px]">(Lowest)</span>}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(q.unit_price)}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{q.quantity}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(q.gst_amount)}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {formatINR(q.freight + q.installation_charges + q.additional_charges)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                              {formatINR(q.total_purchase_cost)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {q.warranty} · {q.delivery_period} · Valid {q.quotation_validity}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {!isLocked &&
                  ['COMPARATIVE_AND_SALE_PRICE', 'PRICING_REVISION', 'BOSS_APPROVAL'].includes(t.stage) &&
                  hasPerm(session, 'comparative:manage') && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-4 text-xs">
                      <div className="font-semibold text-slate-900">Prepare / Revise Sale Price Sheet &amp; Submit to Boss</div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-2">
                          <label className="block text-slate-600 mb-1">Selected OEM Quotation *</label>
                          <select
                            value={selectedQuoteId}
                            onChange={(e) => setSelectedQuoteId(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="">Choose OEM quote...</option>
                            {activeQuotations.map((q) => (
                              <option key={q.id} value={q.id}>
                                {q.oem_name} — {formatINR(q.total_purchase_cost)}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Proposed Selling Price (Ex-GST) *</label>
                          <input
                            type="number"
                            value={proposedSellingPrice}
                            onChange={(e) => setProposedSellingPrice(e.target.value)}
                            placeholder="INR"
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-600 mb-1">Applicable Tax (GST %)</label>
                          <input
                            type="number"
                            value={saleTaxPct}
                            onChange={(e) => setSaleTaxPct(e.target.value)}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-white border border-slate-200 rounded-lg p-3 font-mono tabular-nums">
                        <div>
                          <span className="text-[11px] text-slate-400 block">Purchase Cost</span>
                          <strong>{formatINR(saleSheetCalc.cost)}</strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Gross Profit</span>
                          <strong className={saleSheetCalc.profit >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                            {formatINR(saleSheetCalc.profit)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Gross Margin %</span>
                          <strong>{saleSheetCalc.grossMarginPct.toFixed(2)}%</strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Markup %</span>
                          <strong>{saleSheetCalc.markupPct.toFixed(2)}%</strong>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Final Price (Incl. Tax)</span>
                          <strong className="text-blue-700">{formatINR(saleSheetCalc.finalPrice)}</strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          type="text"
                          value={saleSheetRemarks}
                          onChange={(e) => setSaleSheetRemarks(e.target.value)}
                          placeholder="Commercial justification remarks..."
                          className="flex-1 px-3 py-2 border border-slate-300 rounded-lg bg-white"
                        />
                        <button
                          type="button"
                          disabled={busy || !selectedQuoteId || !proposedSellingPrice}
                          onClick={() =>
                            runAction(async () => {
                              await apiRequest(`/api/tenders/${tenderId}/sale-price-sheet`, {
                                method: 'POST',
                                body: JSON.stringify({
                                  selected_quotation_id: Number(selectedQuoteId),
                                  proposed_selling_price: Number(proposedSellingPrice),
                                  applicable_tax_pct: Number(saleTaxPct),
                                  remarks: saleSheetRemarks,
                                }),
                              });
                            }, 'Sale Price Sheet submitted to Boss for Final Approval.')
                          }
                          className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg disabled:opacity-50"
                        >
                          Submit to Boss Approval →
                        </button>
                      </div>
                    </div>
                  )}
              </div>

              {/* Stage 9: Boss / Final Approval & Revision History */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">Stage 9: Boss / Final Approval &amp; Revision Ledger</h2>

                {!isLocked && t.stage === 'BOSS_APPROVAL' && hasPerm(session, 'pricing:boss_approve') && latestSheet && (
                  <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 space-y-3 text-xs">
                    <div className="font-semibold text-blue-900">
                      Boss Final Approval Required — Sale Price Sheet Rev {latestSheet.revision_no} ({latestSheet.selected_oem_name})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="number"
                        placeholder={`Override Final Price Ex-GST (Current: ${latestSheet.proposed_selling_price})`}
                        value={bossOverridePrice}
                        onChange={(e) => setBossOverridePrice(e.target.value)}
                        className="px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                      />
                      <input
                        type="text"
                        placeholder="Approval / Revision Remarks..."
                        value={bossRemarks}
                        onChange={(e) => setBossRemarks(e.target.value)}
                        className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/boss-approval`, {
                              method: 'POST',
                              body: JSON.stringify({
                                action: 'Approved',
                                override_selling_price: bossOverridePrice ? Number(bossOverridePrice) : undefined,
                                remarks: bossRemarks,
                              }),
                            });
                            setBossOverridePrice('');
                            setBossRemarks('');
                          }, 'Final selling price approved, locked, and dispatched to Sales Review.')
                        }
                        className="px-4 py-2 bg-emerald-700 text-white font-semibold rounded-lg"
                      >
                        Approve &amp; Lock Version
                      </button>
                      <button
                        type="button"
                        disabled={busy || !bossRemarks.trim()}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/boss-approval`, {
                              method: 'POST',
                              body: JSON.stringify({ action: 'Returned', remarks: bossRemarks }),
                            });
                            setBossRemarks('');
                          }, 'Returned to Purchase Manager for revision.')
                        }
                        className="px-4 py-2 bg-red-700 text-white font-semibold rounded-lg disabled:opacity-50"
                      >
                        Return for Revision
                      </button>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3">Rev</th>
                        <th className="py-2 px-3">OEM</th>
                        <th className="py-2 px-3 text-right">Purchase Cost</th>
                        <th className="py-2 px-3 text-right">Selling (Ex-Tax)</th>
                        <th className="py-2 px-3 text-right">Gross Profit</th>
                        <th className="py-2 px-3 text-right">Margin / Markup</th>
                        <th className="py-2 px-3 text-right">Final (Incl. Tax)</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.salePriceSheets.map((s) => (
                        <tr key={s.id}>
                          <td className="py-2.5 px-3 font-mono font-semibold">
                            v{s.revision_no} {s.is_locked === 1 ? '🔒' : ''}
                          </td>
                          <td className="py-2.5 px-3">{s.selected_oem_name}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(s.total_purchase_cost)}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(s.proposed_selling_price)}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">{formatINR(s.gross_profit)}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {s.gross_margin_pct.toFixed(2)}% / {s.markup_pct.toFixed(2)}%
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                            {formatINR(s.final_proposed_price)}
                          </td>
                          <td className="py-2.5 px-3">{s.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 6: SALES INDIVIDUAL REVIEW */}
      {tab === 'sales' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Stage 10: Sales Individual Price Review</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Sales validates the Boss-approved selling price against market L1 intelligence. Confidential OEM costs and margins remain masked.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
            <div>
              <span className="text-slate-400 block">Approved Base Price (Ex-Tax)</span>
              <strong className="text-base font-mono text-slate-900 tabular-nums">
                {formatINR(t.final_selling_price)}
              </strong>
            </div>
            <div>
              <span className="text-slate-400 block">Final Bid Price (Incl. Taxes)</span>
              <strong className="text-base font-mono text-blue-700 tabular-nums">
                {formatINR(t.final_selling_price_with_tax)}
              </strong>
            </div>
            <div>
              <span className="text-slate-400 block">Estimated Tender Value</span>
              <strong className="text-base font-mono text-slate-800 tabular-nums">
                {formatINR(t.estimated_value)}
              </strong>
            </div>
          </div>

          {!isLocked && t.stage === 'SALES_REVIEW' && hasPerm(session, 'sales:review') && (
            <div className="border border-slate-200 rounded-lg p-4 space-y-4 text-xs">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setSalesDecision('ACCEPTED')}
                  className={`px-4 py-2 rounded-lg font-semibold border ${
                    salesDecision === 'ACCEPTED'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Accept Selling Price
                </button>
                <button
                  type="button"
                  onClick={() => setSalesDecision('OBJECTION')}
                  className={`px-4 py-2 rounded-lg font-semibold border ${
                    salesDecision === 'OBJECTION'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  Raise Pricing Objection
                </button>
              </div>

              {salesDecision === 'OBJECTION' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <textarea
                    rows={2}
                    placeholder="Market Analysis *"
                    value={salesForm.market_analysis}
                    onChange={(e) => setSalesForm({ ...salesForm, market_analysis: e.target.value })}
                    className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    placeholder="Expected L1 Price (INR) *"
                    value={salesForm.expected_l1_price}
                    onChange={(e) => setSalesForm({ ...salesForm, expected_l1_price: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <input
                    placeholder="Competitor Information"
                    value={salesForm.competitor_info}
                    onChange={(e) => setSalesForm({ ...salesForm, competitor_info: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded-lg"
                  />
                  <input
                    type="number"
                    placeholder="Expected Winning Price (INR)"
                    value={salesForm.expected_winning_price}
                    onChange={(e) => setSalesForm({ ...salesForm, expected_winning_price: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <input
                    type="number"
                    placeholder="Proposed Selling Price (INR)"
                    value={salesForm.proposed_selling_price}
                    onChange={(e) => setSalesForm({ ...salesForm, proposed_selling_price: e.target.value })}
                    className="px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                  <input
                    placeholder="Reason for Objection *"
                    value={salesForm.objection_reason}
                    onChange={(e) => setSalesForm({ ...salesForm, objection_reason: e.target.value })}
                    className="sm:col-span-2 px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <input
                placeholder="Supporting Remarks"
                value={salesForm.remarks}
                onChange={(e) => setSalesForm({ ...salesForm, remarks: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runAction(async () => {
                    await apiRequest(`/api/tenders/${tenderId}/sales-review`, {
                      method: 'POST',
                      body: JSON.stringify({
                        decision: salesDecision,
                        ...salesForm,
                      }),
                    });
                  }, salesDecision === 'ACCEPTED' ? 'Price accepted! Tender moved to Preparation.' : 'Objection sent to Purchase Manager for revision.')
                }
                className="px-4 py-2 bg-blue-700 text-white font-semibold rounded-lg"
              >
                Submit Sales Review
              </button>
            </div>
          )}

          {data.salesReviews.length > 0 && (
            <div className="divide-y divide-slate-100 text-xs">
              {data.salesReviews.map((sr) => (
                <div key={sr.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <strong className={sr.decision === 'ACCEPTED' ? 'text-emerald-700' : 'text-amber-700'}>
                      {sr.decision}
                    </strong>
                    <span className="text-slate-400 font-mono">
                      {sr.reviewed_by_name} · {formatShortDate(sr.created_at)}
                    </span>
                  </div>
                  {sr.objection_reason && <div className="text-slate-800">Reason: {sr.objection_reason}</div>}
                  {sr.market_analysis && <div className="text-slate-600">Market Analysis: {sr.market_analysis}</div>}
                  {sr.expected_l1_price && (
                    <div className="font-mono text-slate-600">
                      Expected L1: {formatINR(sr.expected_l1_price)} · Competitor: {sr.competitor_info || '—'}
                    </div>
                  )}
                  {sr.remarks && <div className="text-slate-500">Remarks: {sr.remarks}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 7: TENDER PREPARATION & SUBMISSION + WHATSAPP */}
      {tab === 'preparation' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Stage 11: Tender Preparation Checklist</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All mandatory preparation items must be completed (or waived via authorized exception) before submission.
                </p>
              </div>
              {!isLocked && hasPerm(session, 'preparation:custom_task') && data.preparationTasks.length > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <input
                    placeholder="Add custom prep task..."
                    value={newTaskName}
                    onChange={(e) => setNewTaskName(e.target.value)}
                    className="px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                  <label className="inline-flex items-center gap-1 text-slate-600">
                    <input
                      type="checkbox"
                      checked={newTaskMandatory}
                      onChange={(e) => setNewTaskMandatory(e.target.checked)}
                    />
                    Mandatory
                  </label>
                  <button
                    type="button"
                    disabled={busy || !newTaskName.trim()}
                    onClick={() =>
                      runAction(async () => {
                        await apiRequest(`/api/tenders/${tenderId}/preparation-tasks`, {
                          method: 'POST',
                          body: JSON.stringify({ task_name: newTaskName, is_mandatory: newTaskMandatory }),
                        });
                        setNewTaskName('');
                      }, 'Custom preparation task added.')
                    }
                    className="px-3 py-1.5 bg-blue-700 text-white font-semibold rounded-lg disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5 inline" /> Add
                  </button>
                </div>
              )}
            </div>

            {data.preparationTasks.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                Preparation checklist is generated automatically once Sales Individual accepts the approved selling price.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2 px-3">Task</th>
                      <th className="py-2 px-3">Assignee</th>
                      <th className="py-2 px-3">Due Date</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Attachment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.preparationTasks.map((pt) => (
                      <tr key={pt.id}>
                        <td className="py-2 px-3 font-medium text-slate-900">
                          {pt.task_name}{' '}
                          {pt.is_mandatory === 1 && <span className="text-[10px] text-red-600 font-semibold">*</span>}
                        </td>
                        <td className="py-2 px-3">
                          <select
                            disabled={isLocked}
                            value={pt.assigned_user_id || ''}
                            onChange={(e) =>
                              runAction(async () => {
                                await apiRequest(`/api/tenders/${tenderId}/preparation-tasks/${pt.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ assigned_user_id: e.target.value ? Number(e.target.value) : null }),
                                });
                              }, 'Task assignee updated.')
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="">Unassigned</option>
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600">{formatShortDate(pt.due_date)}</td>
                        <td className="py-2 px-3">
                          <select
                            disabled={isLocked}
                            value={pt.status}
                            onChange={(e) =>
                              runAction(async () => {
                                await apiRequest(`/api/tenders/${tenderId}/preparation-tasks/${pt.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ status: e.target.value }),
                                });
                              }, 'Preparation task status updated.')
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                            <option value="Waived">Waived</option>
                          </select>
                        </td>
                        <td className="py-2 px-3">
                          <select
                            disabled={isLocked}
                            value={pt.document_id || ''}
                            onChange={(e) =>
                              runAction(async () => {
                                await apiRequest(`/api/tenders/${tenderId}/preparation-tasks/${pt.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({ document_id: e.target.value ? Number(e.target.value) : null }),
                                });
                              }, 'Document linked to task.')
                            }
                            className="px-2 py-1 border border-slate-300 rounded bg-white max-w-[150px]"
                          >
                            <option value="">Link Vault Doc...</option>
                            {data.documents.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.original_name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!isLocked && t.stage === 'TENDER_PREPARATION' && t.prep_exception_approved !== 1 && hasPerm(session, 'preparation:exception') && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-200 text-xs">
                <input
                  placeholder="Exception reason if bypassing mandatory item..."
                  value={prepExceptionReason}
                  onChange={(e) => setPrepExceptionReason(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg w-72"
                />
                <button
                  type="button"
                  disabled={busy || !prepExceptionReason.trim()}
                  onClick={() =>
                    runAction(async () => {
                      await apiRequest(`/api/tenders/${tenderId}/preparation-exception`, {
                        method: 'POST',
                        body: JSON.stringify({ reason: prepExceptionReason }),
                      });
                    }, 'Preparation exception approved.')
                  }
                  className="px-3 py-1.5 bg-slate-900 text-white font-semibold rounded-lg disabled:opacity-50"
                >
                  Approve Prep Exception
                </button>
              </div>
            )}
          </div>

          {/* Stage 12: Manual GeM Submission + WhatsApp Group Update */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Stage 12: GeM Submission Record &amp; WhatsApp Group Update</h2>

            {!data.submission ? (
              t.stage === 'TENDER_PREPARATION' && hasPerm(session, 'submission:record') ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-slate-600 mb-1">Submission Date *</label>
                    <input
                      type="date"
                      value={submitForm.submission_date}
                      onChange={(e) => setSubmitForm({ ...submitForm, submission_date: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Submission Time *</label>
                    <input
                      type="time"
                      value={submitForm.submission_time}
                      onChange={(e) => setSubmitForm({ ...submitForm, submission_time: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">GeM Acknowledgement No. *</label>
                    <input
                      placeholder="e.g. GEM-ACK-992104"
                      value={submitForm.acknowledgement_number}
                      onChange={(e) => setSubmitForm({ ...submitForm, acknowledgement_number: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 mb-1">Acknowledgement Document</label>
                    <select
                      value={submitForm.acknowledgement_doc_id}
                      onChange={(e) => setSubmitForm({ ...submitForm, acknowledgement_doc_id: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select from Tender Vault...</option>
                      {data.documents.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.original_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-slate-600 mb-1">Submission Remarks</label>
                    <input
                      value={submitForm.submission_remarks}
                      onChange={(e) => setSubmitForm({ ...submitForm, submission_remarks: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-3 flex justify-end">
                    <button
                      type="button"
                      disabled={busy || !submitForm.acknowledgement_number}
                      onClick={() =>
                        runAction(async () => {
                          await apiRequest(`/api/tenders/${tenderId}/submit`, {
                            method: 'POST',
                            body: JSON.stringify(submitForm),
                          });
                        }, 'GeM Bid submission recorded!')
                      }
                      className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg disabled:opacity-50"
                    >
                      Mark Tender as Submitted
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Submission details can be recorded once Tender Preparation is active.</p>
              )
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
                <div className="lg:col-span-6 bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
                  <div className="font-semibold text-emerald-800">Submitted on GeM Portal</div>
                  <div>GeM Bid Number: <strong className="font-mono">{data.submission.gem_bid_number}</strong></div>
                  <div>Submitted At: <strong className="font-mono">{data.submission.submission_date} {data.submission.submission_time}</strong></div>
                  <div>Acknowledgement No: <strong className="font-mono">{data.submission.acknowledgement_number}</strong></div>
                  <div>Submitted By: {data.submission.submitted_by_name}</div>
                  {data.submission.acknowledgement_doc_id && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadAuthorizedFile(
                          `/api/documents/${data.submission!.acknowledgement_doc_id}/download`,
                          data.submission!.acknowledgement_doc_name || 'acknowledgement.pdf'
                        )
                      }
                      className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium pt-1"
                    >
                      <Download className="h-3.5 w-3.5" /> Download Acknowledgement Receipt
                    </button>
                  )}
                </div>

                {/* Manual One-Click WhatsApp Sharing */}
                <div className="lg:col-span-6 border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">WhatsApp Group Update (Manual Share)</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(whatsappText);
                        setCopiedWa(true);
                        setTimeout(() => setCopiedWa(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"
                    >
                      <Copy className="h-3.5 w-3.5" /> {copiedWa ? 'Copied' : 'Copy Text'}
                    </button>
                  </div>
                  <pre className="bg-slate-50 border border-slate-200 rounded p-2.5 text-[11px] font-mono whitespace-pre-wrap text-slate-700">
                    {whatsappText}
                  </pre>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold rounded-lg"
                  >
                    <MessageSquareShare className="h-4 w-4" />
                    <span>Open &amp; Share on WhatsApp</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 8: EVALUATION, L1 TRACKING & PROCESS CLOSURE */}
      {tab === 'evaluation' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Evaluation Progression */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Stage 13: Evaluation Status Log</h2>
              {!isLocked && ['SUBMITTED', 'EVALUATION'].includes(t.stage) && hasPerm(session, 'evaluation:manage') && (
                <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
                  <select
                    value={evalStatus}
                    onChange={(e) => setEvalStatus(e.target.value as EvaluationStatus)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {[
                      'Submitted',
                      'Technical Evaluation',
                      'Technical Qualified',
                      'Technical Disqualified',
                      'Financial Evaluation',
                      'Reverse Auction',
                      'Awarded',
                      'Lost',
                      'Cancelled',
                    ].map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <select
                    value={evalDocId}
                    onChange={(e) => setEvalDocId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Supporting Doc (Optional)</option>
                    {data.documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.original_name}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Evaluation remarks..."
                    value={evalRemarks}
                    onChange={(e) => setEvalRemarks(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await apiRequest(`/api/tenders/${tenderId}/evaluation`, {
                          method: 'POST',
                          body: JSON.stringify({
                            evaluation_status: evalStatus,
                            remarks: evalRemarks,
                            document_id: evalDocId ? Number(evalDocId) : null,
                          }),
                        });
                        setEvalRemarks('');
                      }, 'Evaluation status updated.')
                    }
                    className="w-full py-2 bg-blue-700 text-white font-semibold rounded-lg"
                  >
                    Update Evaluation Progress
                  </button>
                </div>
              )}

              <div className="divide-y divide-slate-100 text-xs">
                {data.evaluations.map((ev) => (
                  <div key={ev.id} className="py-2.5">
                    <div className="flex items-center justify-between">
                      <strong className="text-slate-900">{ev.evaluation_status}</strong>
                      <span className="font-mono text-slate-400">{formatShortDate(ev.created_at)}</span>
                    </div>
                    {ev.remarks && <p className="text-slate-600 mt-0.5">{ev.remarks}</p>}
                    <div className="text-[11px] text-slate-400">By {ev.updated_by_name}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* L1 Status & Result Tracking + Process Closure */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <h2 className="text-sm font-semibold text-slate-900">L1 Price Intelligence &amp; Final Outcome</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-600 mb-1">L1 Status</label>
                  <select
                    disabled={isLocked}
                    value={resultForm.l1_status}
                    onChange={(e) => setResultForm({ ...resultForm, l1_status: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Unknown">Unknown</option>
                    <option value="Yes">Yes (We are L1)</option>
                    <option value="No">No (Competitor L1)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">L1 Party Name</label>
                  <input
                    disabled={isLocked}
                    value={resultForm.l1_party_name}
                    onChange={(e) => setResultForm({ ...resultForm, l1_party_name: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">L1 Price (INR)</label>
                  <input
                    disabled={isLocked}
                    type="number"
                    value={resultForm.l1_price}
                    onChange={(e) => setResultForm({ ...resultForm, l1_price: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Our Final Quoted Price</label>
                  <input
                    disabled={isLocked}
                    type="number"
                    value={resultForm.our_final_quoted_price}
                    onChange={(e) => setResultForm({ ...resultForm, our_final_quoted_price: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Result Outcome</label>
                  <select
                    disabled={isLocked}
                    value={resultForm.result_outcome}
                    onChange={(e) => setResultForm({ ...resultForm, result_outcome: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Awarded">Awarded</option>
                    <option value="Lost">Lost</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Awarded Value (INR)</label>
                  <input
                    disabled={isLocked}
                    type="number"
                    value={resultForm.awarded_value}
                    onChange={(e) => setResultForm({ ...resultForm, awarded_value: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-600 mb-1">Awarded Company</label>
                  <input
                    disabled={isLocked}
                    value={resultForm.awarded_company}
                    onChange={(e) => setResultForm({ ...resultForm, awarded_company: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Reverse Auction Details</label>
                  <input
                    disabled={isLocked}
                    value={resultForm.reverse_auction_details}
                    onChange={(e) => setResultForm({ ...resultForm, reverse_auction_details: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-slate-600 mb-1">Result Remarks</label>
                  <input
                    disabled={isLocked}
                    value={resultForm.result_remarks}
                    onChange={(e) => setResultForm({ ...resultForm, result_remarks: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {data.result && data.result.price_difference !== null && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono flex flex-wrap gap-6">
                  <div>
                    Price Diff vs L1:{' '}
                    <strong className={data.result.price_difference > 0 ? 'text-red-700' : 'text-emerald-700'}>
                      {formatINR(data.result.price_difference)} ({data.result.price_difference_pct}%)
                    </strong>
                  </div>
                </div>
              )}

              {!isLocked && hasPerm(session, 'evaluation:manage') && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runAction(async () => {
                        await apiRequest(`/api/tenders/${tenderId}/result`, {
                          method: 'POST',
                          body: JSON.stringify(resultForm),
                        });
                      }, 'L1 & tender result metrics saved.')
                    }
                    className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg"
                  >
                    Save L1 &amp; Result Details
                  </button>
                </div>
              )}

              {/* Stage 14: Process Completed */}
              {!isLocked && hasPerm(session, 'tender:close') && (
                <div className="border-t border-slate-200 pt-4 space-y-3 text-xs">
                  <div className="font-semibold text-slate-900">Stage 14: Final Process Closure</div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      placeholder="Mandatory closing remarks for archival..."
                      value={closingRemarks}
                      onChange={(e) => setClosingRemarks(e.target.value)}
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={busy || !closingRemarks.trim()}
                      onClick={() =>
                        runAction(async () => {
                          await apiRequest(`/api/tenders/${tenderId}/complete`, {
                            method: 'POST',
                            body: JSON.stringify({ closing_remarks: closingRemarks }),
                          });
                        }, 'Tender lifecycle marked Process Completed and locked.')
                      }
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-lg disabled:opacity-50"
                    >
                      Mark Process Completed
                    </button>
                  </div>
                </div>
              )}

              {isLocked && (
                <div className="border-t border-slate-200 pt-4 space-y-3 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <strong>Closed &amp; Preserved:</strong> {t.closing_remarks || t.no_go_reason}
                  </div>
                  {hasPerm(session, 'tender:post_close_edit') && (
                    <div className="space-y-2 bg-amber-50/50 border border-amber-200 rounded-lg p-3">
                      <div className="font-semibold text-amber-900">Audited Post-Closure Correction</div>
                      <input
                        placeholder="Mandatory audit reason for modifying a completed tender..."
                        value={postCloseReason}
                        onChange={(e) => setPostCloseReason(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                      />
                      <input
                        placeholder="Updated closing remarks..."
                        value={postCloseRemarks}
                        onChange={(e) => setPostCloseRemarks(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy || !postCloseReason.trim()}
                        onClick={() =>
                          runAction(async () => {
                            await apiRequest(`/api/tenders/${tenderId}/post-close-correction`, {
                              method: 'POST',
                              body: JSON.stringify({
                                correction_reason: postCloseReason,
                                closing_remarks: postCloseRemarks || t.closing_remarks,
                              }),
                            });
                            setPostCloseReason('');
                            setPostCloseRemarks('');
                          }, 'Audited post-closure correction recorded.')
                        }
                        className="px-3 py-1.5 bg-amber-700 text-white font-semibold rounded disabled:opacity-50"
                      >
                        Record Audited Correction
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 9: CHRONOLOGICAL ACTIVITY & AUDIT TIMELINE */}
      {tab === 'timeline' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">Chronological Tender Activity &amp; Audit Trail</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {data.auditTimeline.map((log) => (
              <div key={log.id} className="py-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">
                    {log.action.replace(/_/g, ' ')} <span className="font-normal text-slate-500">· {log.module}</span>
                  </div>
                  {log.remarks && <div className="text-slate-600 mt-0.5">{log.remarks}</div>}
                </div>
                <div className="text-right font-mono text-[11px] text-slate-400">
                  <div>{log.user_name} ({log.user_role})</div>
                  <div>{log.created_at}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
