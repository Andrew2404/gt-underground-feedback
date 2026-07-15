/** Monetary values are integer tetri (1 GEL = 100 tetri). */
export type MoneyTetri = number;

export type Role =
  | "gt_office"
  | "gt_service"
  | "municipality_office"
  | "municipality_inspector";

export type DomainAction =
  | "report.create"
  | "report.edit"
  | "report.submit"
  | "report.verify"
  | "report.lock"
  | "funding.decide"
  | "gt_decision.set"
  | "work_order.generate"
  | "repair.start"
  | "repair.submit"
  | "repair.issue_report"
  | "acceptance.accept"
  | "acceptance.rework"
  | "contract.manage";

export type ReportStatus =
  | "draft"
  | "submitted"
  | "verifying"
  | "awaiting_funding"
  | "funding_submitted"
  | "decided"
  | "work_ordered"
  | "closed";

export type VerificationStatus = "pending" | "verified" | "rejected";
export type FundingStatus = "pending" | "funded" | "declined";
export type GtDecision = "accept" | "reject" | "hold";

export interface InspectionEvidence {
  readonly id: string;
  readonly locationId: string;
  readonly url: string;
  readonly capturedAt: string;
}

export interface ReportItem {
  readonly id: string;
  readonly systemId: string;
  readonly locationId: string;
  readonly districtId: string;
  readonly repairCatalogId: string;
  readonly quantity: number;
  readonly unitPriceTetri: MoneyTetri;
  readonly isOutOfCatalog?: boolean;
  readonly verificationStatus: VerificationStatus;
  readonly verificationNote?: string;
  readonly fundingStatus: FundingStatus;
  readonly contractId?: string;
  readonly gtDecision?: GtDecision;
  readonly gtDecisionNote?: string;
  readonly workOrderId?: string;
}

export interface InspectionReport {
  readonly id: string;
  readonly status: ReportStatus;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly items: readonly ReportItem[];
  readonly evidence: readonly InspectionEvidence[];
  readonly submittedAt?: string;
  readonly verificationStartedAt?: string;
  readonly verifiedAt?: string;
  readonly lockedAt?: string;
  readonly fundedAt?: string;
  readonly decidedAt?: string;
}

export interface FundingSelection {
  readonly itemId: string;
  readonly selected: boolean;
  readonly contractId?: string;
}

export interface Contract {
  readonly id: string;
  readonly number: string;
  readonly status: "draft" | "active" | "closed" | "cancelled";
  readonly districtIds: "all" | readonly string[];
  readonly budgetTetri: MoneyTetri;
  readonly signedOn?: string;
  readonly lastRequestOn: string;
  readonly endsOn: string;
}

export interface ContractUsage {
  readonly committedTetri: MoneyTetri;
  readonly outOfCatalogCommittedTetri?: MoneyTetri;
}

export interface BudgetLine {
  readonly id: string;
  readonly districtId: string;
  readonly contractId: string;
  readonly quantity: number;
  readonly unitPriceTetri: MoneyTetri;
  readonly isOutOfCatalog?: boolean;
}

export interface BudgetValidation {
  readonly contractId: string;
  readonly allocationTetri: MoneyTetri;
  readonly outOfCatalogAllocationTetri: MoneyTetri;
  readonly committedAfterTetri: MoneyTetri;
  readonly remainingAfterTetri: MoneyTetri;
  readonly outOfCatalogSharePct: number;
}

export type WorkOrderStatus =
  | "open"
  | "in_progress"
  | "awaiting_acceptance"
  | "rework_required"
  | "accepted"
  | "cancelled";

export type WorkOrderItemStatus =
  | "pending"
  | "in_progress"
  | "submitted"
  | "rework_required"
  | "accepted";

export interface WorkOrderItem {
  readonly id: string;
  readonly reportItemId: string;
  readonly systemId: string;
  readonly locationId: string;
  readonly districtId: string;
  readonly repairCatalogId: string;
  readonly contractId: string;
  readonly quantity: number;
  readonly unitPriceTetri: MoneyTetri;
  readonly lineValueTetri: MoneyTetri;
  readonly status: WorkOrderItemStatus;
}

export interface RepairEvidence {
  readonly id: string;
  readonly stage: "pre" | "post";
  readonly itemIds: readonly string[];
  readonly url: string;
  readonly capturedAt: string;
}

export interface RepairIssue {
  readonly id: string;
  readonly systemId: string;
  readonly status: "pending" | "approved" | "rejected" | "converted";
}

export interface AcceptanceEvent {
  readonly decision: "accept" | "rework";
  readonly reviewedAt: string;
  readonly signature?: string;
  readonly reason?: string;
}

export interface WorkOrder {
  readonly id: string;
  readonly reportId: string;
  readonly status: WorkOrderStatus;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly submittedAt?: string;
  readonly acceptedAt?: string;
  readonly latestReworkAt?: string;
  readonly totalValueTetri: MoneyTetri;
  readonly items: readonly WorkOrderItem[];
  readonly evidence: readonly RepairEvidence[];
  readonly issues: readonly RepairIssue[];
  readonly acceptanceHistory: readonly AcceptanceEvent[];
}

export type AcceptanceDecision =
  | { readonly decision: "accept"; readonly signature: string }
  | { readonly decision: "rework"; readonly reason: string };

export interface SlaPolicy {
  readonly defectActDays: number;
  readonly repairDays: number;
  readonly replacedPartWarrantyMonths: number;
  readonly inspectionCadenceMonths: number;
}

export type SlaState =
  | "on_track"
  | "due_today"
  | "overdue"
  | "completed_on_time"
  | "completed_late";

export interface SlaClock {
  readonly startedOn: string;
  readonly dueOn: string;
  readonly completedOn?: string;
  readonly state: SlaState;
  /** Positive before the deadline, zero on it, negative after it. */
  readonly remainingDays: number;
  readonly overdueDays: number;
}

