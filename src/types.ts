export type UserRole =
  | 'EXECUTIVE'
  | 'SENIOR_EXECUTIVE'
  | 'PURCHASE_MANAGER'
  | 'PURCHASE_EXECUTIVE'
  | 'BOSS'
  | 'SALES_INDIVIDUAL'
  | 'ADMIN';

export type WorkflowStage =
  | 'REGISTERED'
  | 'ELIGIBILITY_REVIEW'
  | 'GO_NOGO_DECISION'
  | 'NO_GO_CLOSED'
  | 'OEM_COORDINATION'
  | 'PURCHASE_INQUIRY'
  | 'QUOTATION_COLLECTION'
  | 'PRICING_VERIFICATION_SE'
  | 'PRICING_VERIFICATION_PM'
  | 'COMPARATIVE_AND_SALE_PRICE'
  | 'BOSS_APPROVAL'
  | 'SALES_REVIEW'
  | 'PRICING_REVISION'
  | 'TENDER_PREPARATION'
  | 'SUBMITTED'
  | 'EVALUATION'
  | 'PROCESS_COMPLETED';

export type EvaluationStatus =
  | 'Submitted'
  | 'Technical Evaluation'
  | 'Technical Qualified'
  | 'Technical Disqualified'
  | 'Financial Evaluation'
  | 'Reverse Auction'
  | 'Awarded'
  | 'Lost'
  | 'Cancelled';

export interface User {
  id: number;
  username?: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  designation: string;
  phone?: string;
  is_active: number;
  created_at: string;
}

export interface AuthSession {
  token: string;
  user: User;
  permissions: string[];
}

export interface MasterDataItem {
  id: number;
  type: string;
  label: string;
  value: string;
  metadata_json?: string;
  sort_order: number;
  is_active: number;
}

export interface OemMaster {
  id: number;
  oem_name: string;
  company_details: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  product_categories: string;
  product_details: string;
  authorization_validity: string;
  status: string;
  remarks: string;
  created_at: string;
}

export interface DocumentRecord {
  id: number;
  tender_id: number | null;
  oem_id: number | null;
  category: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  version: number;
  expiry_date: string | null;
  is_confidential: number;
  uploaded_by: number;
  uploaded_by_name?: string;
  tender_internal_id?: string;
  oem_name?: string;
  created_at: string;
}

export interface Tender {
  id: number;
  internal_tender_id: string;
  gem_bid_number: string;
  title: string;
  product_name: string;
  category: string;
  quantity: number;
  department_org: string;
  estimated_value: number;
  emd_amount: number;
  tender_fee: number;
  delivery_location: string;
  consignee_details: string;
  bid_start_date: string;
  bid_end_date: string;
  technical_opening_date: string;
  gem_url: string;
  assigned_executive_id: number | null;
  assigned_executive_name?: string;
  assigned_sales_id: number | null;
  assigned_sales_name?: string;
  stage: WorkflowStage;
  status: string;
  go_nogo_decision: 'PENDING' | 'GO' | 'NO_GO';
  no_go_reason: string | null;
  oem_exception_approved: number;
  oem_exception_reason: string | null;
  prep_exception_approved: number;
  prep_exception_reason: string | null;
  eligibility_pct: number;
  final_selling_price: number | null;
  final_selling_price_with_tax: number | null;
  evaluation_status: EvaluationStatus | null;
  is_completed: number;
  closing_remarks: string | null;
  remarks: string;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export interface EligibilityItem {
  id: number;
  tender_id: number;
  category: string;
  requirement: string;
  applicability: 'Applicable' | 'Not Applicable';
  compliance_status: 'Compliant' | 'Non-Compliant' | 'Pending';
  verification_status: 'Pending' | 'Verified' | 'Flagged';
  supporting_document_id: number | null;
  supporting_document_name?: string;
  remarks: string;
  updated_by_name?: string;
  updated_at: string;
}

export interface GoNoGoEntry {
  id: number;
  tender_id: number;
  decision: 'GO' | 'NO_GO';
  reason: string;
  remarks: string;
  decided_by_name: string;
  created_at: string;
}

export interface TenderOemLink {
  id: number;
  tender_id: number;
  oem_id: number;
  oem_name: string;
  contact_person: string;
  email: string;
  phone: string;
  authorization_validity: string;
  notes: string;
}

export interface OemDocRequest {
  id: number;
  tender_id: number;
  oem_id: number;
  oem_name?: string;
  document_name: string;
  doc_type: string;
  requested_date: string;
  expected_date: string;
  received_date: string | null;
  expiry_date: string | null;
  status: 'Requested' | 'Pending' | 'Received' | 'Expired' | 'Waived';
  document_id: number | null;
  document_name_file?: string;
  remarks: string;
  last_reminded_at: string | null;
}

export interface PurchaseInquiry {
  id: number;
  tender_id: number;
  product: string;
  quantity: number;
  oem_details: string;
  technical_requirements: string;
  required_quotation_date: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  supporting_document_id: number | null;
  supporting_document_name?: string;
  remarks: string;
  submitted_by_name: string;
  assigned_purchase_exec_id: number | null;
  assigned_purchase_exec_name?: string;
  assigned_at: string | null;
  expected_completion_date: string | null;
  status: 'Pending Assignment' | 'Assigned' | 'Quotations Collected' | 'Completed';
  created_at: string;
}

export interface OemQuotation {
  id: number;
  tender_id: number;
  oem_id: number | null;
  oem_name: string;
  product: string;
  quantity: number;
  unit_price: number;
  basic_amount: number;
  gst_pct: number;
  gst_amount: number;
  freight: number;
  installation_charges: number;
  additional_charges: number;
  total_purchase_cost: number;
  warranty: string;
  delivery_period: string;
  payment_terms: string;
  quotation_validity: string;
  document_id: number | null;
  document_name?: string;
  remarks: string;
  revision_no: number;
  is_superseded: number;
  entered_by_name?: string;
  created_at: string;
}

export interface PricingVerification {
  id: number;
  tender_id: number;
  stage_level: 'PURCHASE_EXEC_SUBMIT' | 'SENIOR_EXEC_VERIFY' | 'PURCHASE_MANAGER_APPROVE';
  action: 'Submitted' | 'Approved' | 'Returned';
  revision_no: number;
  remarks: string;
  acted_by_name: string;
  acted_by_role: string;
  created_at: string;
}

export interface SalePriceSheet {
  id: number;
  tender_id: number;
  revision_no: number;
  selected_quotation_id: number | null;
  selected_oem_name: string;
  total_purchase_cost: number;
  proposed_selling_price: number;
  gross_profit: number;
  gross_margin_pct: number;
  markup_pct: number;
  applicable_tax_pct: number;
  tax_amount: number;
  final_proposed_price: number;
  status: 'Draft' | 'Pending Boss Approval' | 'Approved' | 'Returned for Revision' | 'Objected by Sales';
  is_locked: number;
  remarks: string;
  prepared_by_name: string;
  approved_by_name?: string;
  approved_at?: string | null;
  created_at: string;
}

export interface SalesObjection {
  id: number;
  tender_id: number;
  sale_price_sheet_id: number;
  decision: 'ACCEPTED' | 'OBJECTION';
  market_analysis: string;
  expected_l1_price: number | null;
  competitor_info: string;
  expected_winning_price: number | null;
  proposed_selling_price: number | null;
  objection_reason: string;
  remarks: string;
  reviewed_by_name: string;
  created_at: string;
}

export interface PreparationTask {
  id: number;
  tender_id: number;
  task_name: string;
  is_mandatory: number;
  assigned_user_id: number | null;
  assigned_user_name?: string;
  due_date: string | null;
  status: 'Pending' | 'In Progress' | 'Completed' | 'Waived';
  document_id: number | null;
  document_name?: string;
  remarks: string;
  completed_at: string | null;
}

export interface TenderSubmission {
  id: number;
  tender_id: number;
  gem_bid_number: string;
  submission_date: string;
  submission_time: string;
  submitted_by_name: string;
  acknowledgement_number: string;
  acknowledgement_doc_id: number | null;
  acknowledgement_doc_name?: string;
  submission_remarks: string;
  created_at: string;
}

export interface TenderEvaluation {
  id: number;
  tender_id: number;
  evaluation_status: EvaluationStatus;
  remarks: string;
  document_id: number | null;
  document_name?: string;
  updated_by_name: string;
  created_at: string;
}

export interface TenderResult {
  id: number;
  tender_id: number;
  l1_status: 'Yes' | 'No' | 'Unknown';
  l1_party_name: string;
  l1_price: number | null;
  our_final_quoted_price: number | null;
  price_difference: number | null;
  price_difference_pct: number | null;
  reverse_auction_details: string;
  awarded_company: string;
  awarded_value: number | null;
  result_outcome: 'Pending' | 'Awarded' | 'Lost' | 'Cancelled';
  result_remarks: string;
  updated_by_name: string;
  updated_at: string;
}

export interface NotificationItem {
  id: number;
  user_id: number;
  tender_id: number | null;
  tender_internal_id?: string;
  event_type: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface AuditLogItem {
  id: number;
  user_id: number | null;
  user_name: string;
  user_role: string;
  action: string;
  module: string;
  tender_id: number | null;
  tender_internal_id?: string;
  previous_value: string | null;
  new_value: string | null;
  remarks: string;
  ip_address: string | null;
  created_at: string;
}

export interface TenderDetailPayload {
  tender: Tender;
  confidentialAllowed: boolean;
  documents: DocumentRecord[];
  eligibility: EligibilityItem[];
  goNoGoHistory: GoNoGoEntry[];
  oems: TenderOemLink[];
  oemDocs: OemDocRequest[];
  inquiry: PurchaseInquiry | null;
  quotations: OemQuotation[] | null;
  verifications: PricingVerification[];
  salePriceSheets: SalePriceSheet[];
  salesReviews: SalesObjection[];
  preparationTasks: PreparationTask[];
  submission: TenderSubmission | null;
  evaluations: TenderEvaluation[];
  result: TenderResult | null;
  auditTimeline: AuditLogItem[];
}
