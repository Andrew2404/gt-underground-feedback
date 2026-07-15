import { calculateLineValueTetri, validateContractBudget } from "./budget";
import { guardRole } from "./permissions";
import { failure, success, type DomainResult } from "./result";
import type {
  AcceptanceDecision,
  BudgetLine,
  BudgetValidation,
  Contract,
  ContractUsage,
  FundingSelection,
  GtDecision,
  InspectionReport,
  ReportItem,
  RepairEvidence,
  Role,
  WorkOrder,
  WorkOrderItem,
} from "./types";

function nonBlank(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

export function isReportLocked(report: InspectionReport): boolean {
  return Boolean(report.lockedAt) || !["draft", "submitted"].includes(report.status);
}

export function canEditReport(role: Role, report: InspectionReport): boolean {
  return role === "gt_service" && !isReportLocked(report);
}

export function validateReportSubmission(
  role: Role,
  report: InspectionReport,
): DomainResult<true> {
  const permission = guardRole(role, "report.submit");
  if (!permission.ok) return permission;
  if (report.status !== "draft") {
    return failure("INVALID_STATE", "Only a draft report can be submitted.");
  }
  if (report.items.length === 0) {
    return failure("INVALID_INPUT", "A report must contain at least one repair line.");
  }
  for (const item of report.items) {
    const value = calculateLineValueTetri(item.quantity, item.unitPriceTetri);
    if (!value.ok) {
      return failure(value.code, `Report item ${item.id}: ${value.message}`, {
        details: { itemId: item.id },
      });
    }
  }
  const evidencedLocations = new Set(
    report.evidence.filter((e) => nonBlank(e.url)).map((e) => e.locationId),
  );
  const missingLocations = [
    ...new Set(report.items.map((item) => item.locationId)),
  ].filter((locationId) => !evidencedLocations.has(locationId));
  if (missingLocations.length > 0) {
    return failure("MISSING_EVIDENCE", "Every affected location needs inspection evidence.", {
      details: { missingLocationIds: missingLocations },
    });
  }
  return success(true);
}

export function submitReport(
  role: Role,
  report: InspectionReport,
  submittedAt: string,
): DomainResult<InspectionReport> {
  const guard = validateReportSubmission(role, report);
  if (!guard.ok) return guard;
  return success({ ...report, status: "submitted", submittedAt });
}

export function startReportVerification(
  role: Role,
  report: InspectionReport,
  startedAt: string,
): DomainResult<InspectionReport> {
  const permission = guardRole(role, "report.lock");
  if (!permission.ok) return permission;
  if (report.status !== "submitted") {
    return failure("INVALID_STATE", "Only a submitted report can enter verification.");
  }
  if (report.lockedAt) {
    return failure("REPORT_LOCKED", "The report has already been locked.");
  }
  return success({
    ...report,
    status: "verifying",
    verificationStartedAt: startedAt,
    lockedAt: startedAt,
  });
}

export function verifyReportItem(
  role: Role,
  report: InspectionReport,
  itemId: string,
  verification: "verified" | "rejected",
  note?: string,
): DomainResult<InspectionReport> {
  const permission = guardRole(role, "report.verify");
  if (!permission.ok) return permission;
  if (report.status !== "verifying") {
    return failure("INVALID_STATE", "Report items can only be verified during verification.");
  }
  const item = report.items.find((candidate) => candidate.id === itemId);
  if (!item) return failure("NOT_FOUND", `Report item ${itemId} was not found.`);
  if (verification === "rejected" && !nonBlank(note)) {
    return failure("INVALID_INPUT", "A rejected report item requires a reason.", {
      field: "note",
    });
  }
  return success({
    ...report,
    items: report.items.map((candidate) =>
      candidate.id === itemId
        ? { ...candidate, verificationStatus: verification, verificationNote: note }
        : candidate,
    ),
  });
}

export function finalizeReportVerification(
  role: Role,
  report: InspectionReport,
  verifiedAt: string,
): DomainResult<InspectionReport> {
  const permission = guardRole(role, "report.verify");
  if (!permission.ok) return permission;
  if (report.status !== "verifying") {
    return failure("INVALID_STATE", "Report is not being verified.");
  }
  const pending = report.items.filter((item) => item.verificationStatus === "pending");
  if (pending.length > 0) {
    return failure("INCOMPLETE_VERIFICATION", "Every report row must be verified or rejected.", {
      details: { pendingItemIds: pending.map((item) => item.id) },
    });
  }
  if (!report.items.some((item) => item.verificationStatus === "verified")) {
    return failure("INCOMPLETE_VERIFICATION", "At least one report row must be verified.");
  }
  return success({ ...report, status: "awaiting_funding", verifiedAt });
}

export interface MunicipalFundingInput {
  readonly role: Role;
  readonly report: InspectionReport;
  readonly selections: readonly FundingSelection[];
  readonly contracts: readonly Contract[];
  readonly usageByContract: Readonly<Record<string, ContractUsage | undefined>>;
  readonly asOf: string;
  readonly outOfCatalogCapPct: number;
}

export interface MunicipalFundingResult {
  readonly report: InspectionReport;
  readonly budgetValidations: readonly BudgetValidation[];
}

export function submitMunicipalFunding(
  input: MunicipalFundingInput,
): DomainResult<MunicipalFundingResult> {
  const permission = guardRole(input.role, "funding.decide");
  if (!permission.ok) return permission;
  if (input.report.status !== "awaiting_funding") {
    return failure("INVALID_STATE", "Report is not awaiting municipal funding.");
  }
  const verified = input.report.items.filter((item) => item.verificationStatus === "verified");
  const selectionsByItem = new Map(input.selections.map((selection) => [selection.itemId, selection]));
  const missing = verified.filter((item) => !selectionsByItem.has(item.id));
  if (missing.length > 0) {
    return failure("INCOMPLETE_FUNDING", "Every verified row needs a funding decision.", {
      details: { missingItemIds: missing.map((item) => item.id) },
    });
  }
  const selected = verified.filter((item) => selectionsByItem.get(item.id)?.selected);
  if (selected.length === 0) {
    return failure("INCOMPLETE_FUNDING", "At least one verified row must be funded.");
  }

  const budgetLinesByContract = new Map<string, BudgetLine[]>();
  for (const item of selected) {
    const selection = selectionsByItem.get(item.id)!;
    if (!nonBlank(selection.contractId)) {
      return failure("INCOMPLETE_FUNDING", `Funded row ${item.id} needs a contract.`, {
        details: { itemId: item.id },
      });
    }
    const lines = budgetLinesByContract.get(selection.contractId!) ?? [];
    lines.push({
      id: item.id,
      districtId: item.districtId,
      contractId: selection.contractId!,
      quantity: item.quantity,
      unitPriceTetri: item.unitPriceTetri,
      isOutOfCatalog: item.isOutOfCatalog,
    });
    budgetLinesByContract.set(selection.contractId!, lines);
  }

  const budgetValidations: BudgetValidation[] = [];
  for (const [contractId, lines] of budgetLinesByContract) {
    const contract = input.contracts.find((candidate) => candidate.id === contractId);
    if (!contract) return failure("NOT_FOUND", `Contract ${contractId} was not found.`);
    const usage = input.usageByContract[contractId] ?? { committedTetri: 0 };
    const validation = validateContractBudget(contract, lines, {
      ...usage,
      asOf: input.asOf,
      outOfCatalogCapPct: input.outOfCatalogCapPct,
    });
    if (!validation.ok) return validation;
    budgetValidations.push(validation.value);
  }

  const fundedAt = input.asOf;
  const report: InspectionReport = {
    ...input.report,
    status: "funding_submitted",
    fundedAt,
    items: input.report.items.map((item) => {
      if (item.verificationStatus !== "verified") return item;
      const selection = selectionsByItem.get(item.id)!;
      return selection.selected
        ? { ...item, fundingStatus: "funded", contractId: selection.contractId }
        : { ...item, fundingStatus: "declined", contractId: undefined };
    }),
  };
  return success({ report, budgetValidations });
}

export function setGtDecision(
  role: Role,
  report: InspectionReport,
  itemId: string,
  decision: GtDecision,
  note?: string,
): DomainResult<InspectionReport> {
  const permission = guardRole(role, "gt_decision.set");
  if (!permission.ok) return permission;
  if (report.status !== "funding_submitted" && report.status !== "decided") {
    return failure("INVALID_STATE", "GT decisions require a municipality-funded report.");
  }
  const item = report.items.find((candidate) => candidate.id === itemId);
  if (!item) return failure("NOT_FOUND", `Report item ${itemId} was not found.`);
  if (item.fundingStatus !== "funded") {
    return failure("INVALID_STATE", "GT can only decide funded rows.");
  }
  if ((decision === "reject" || decision === "hold") && !nonBlank(note)) {
    return failure("INVALID_INPUT", `${decision} requires a reason.`, { field: "note" });
  }
  const items = report.items.map((candidate) =>
    candidate.id === itemId
      ? { ...candidate, gtDecision: decision, gtDecisionNote: note }
      : candidate,
  );
  const allDecided = items
    .filter((candidate) => candidate.fundingStatus === "funded")
    .every((candidate) => Boolean(candidate.gtDecision));
  return success({ ...report, items, status: allDecided ? "decided" : report.status });
}

export interface WorkOrderGenerationResult {
  readonly report: InspectionReport;
  readonly workOrder: WorkOrder;
}

export function generateWorkOrder(input: {
  readonly role: Role;
  readonly report: InspectionReport;
  readonly workOrderId: string;
  readonly createdAt: string;
}): DomainResult<WorkOrderGenerationResult> {
  const permission = guardRole(input.role, "work_order.generate");
  if (!permission.ok) return permission;
  if (input.report.status !== "decided") {
    return failure("INCOMPLETE_DECISIONS", "All funded rows need a GT decision first.");
  }
  if (!nonBlank(input.workOrderId)) {
    return failure("INVALID_INPUT", "Work order ID is required.");
  }
  const funded = input.report.items.filter((item) => item.fundingStatus === "funded");
  if (funded.some((item) => !item.gtDecision)) {
    return failure("INCOMPLETE_DECISIONS", "All funded rows need a GT decision first.");
  }
  const accepted = funded.filter(
    (item) => item.gtDecision === "accept" && !item.workOrderId,
  );
  if (accepted.length === 0) {
    return failure("INVALID_INPUT", "At least one accepted row is required for a work order.");
  }

  const items: WorkOrderItem[] = [];
  for (const item of accepted) {
    if (!item.contractId) {
      return failure("INVALID_STATE", `Accepted row ${item.id} has no funding contract.`);
    }
    const lineValue = calculateLineValueTetri(item.quantity, item.unitPriceTetri);
    if (!lineValue.ok) return lineValue;
    items.push({
      id: `${input.workOrderId}:${item.id}`,
      reportItemId: item.id,
      systemId: item.systemId,
      locationId: item.locationId,
      districtId: item.districtId,
      repairCatalogId: item.repairCatalogId,
      contractId: item.contractId,
      quantity: item.quantity,
      unitPriceTetri: item.unitPriceTetri,
      lineValueTetri: lineValue.value,
      status: "pending",
    });
  }
  const totalValueTetri = items.reduce((total, item) => total + item.lineValueTetri, 0);
  const workOrder: WorkOrder = {
    id: input.workOrderId,
    reportId: input.report.id,
    status: "open",
    createdAt: input.createdAt,
    totalValueTetri,
    items,
    evidence: [],
    issues: [],
    acceptanceHistory: [],
  };
  const acceptedIds = new Set(accepted.map((item) => item.id));
  return success({
    workOrder,
    report: {
      ...input.report,
      status: "work_ordered",
      decidedAt: input.createdAt,
      items: input.report.items.map((item) =>
        acceptedIds.has(item.id) ? { ...item, workOrderId: input.workOrderId } : item,
      ),
    },
  });
}

export function startRepair(
  role: Role,
  workOrder: WorkOrder,
  startedAt: string,
): DomainResult<WorkOrder> {
  const permission = guardRole(role, "repair.start");
  if (!permission.ok) return permission;
  if (workOrder.status !== "open") {
    return failure("INVALID_STATE", "Only an open work order can be started.");
  }
  return success({
    ...workOrder,
    status: "in_progress",
    startedAt,
    items: workOrder.items.map((item) => ({ ...item, status: "in_progress" })),
  });
}

function evidenceCoversItem(
  evidence: readonly RepairEvidence[],
  itemId: string,
  stage: "pre" | "post",
  after?: string,
): boolean {
  const afterTime = after ? new Date(after).getTime() : Number.NEGATIVE_INFINITY;
  return evidence.some((entry) => {
    const capturedAt = new Date(entry.capturedAt).getTime();
    return (
      entry.stage === stage &&
      entry.itemIds.includes(itemId) &&
      nonBlank(entry.url) &&
      Number.isFinite(capturedAt) &&
      capturedAt >= afterTime
    );
  });
}

export function validateRepairSubmission(
  role: Role,
  workOrder: WorkOrder,
): DomainResult<true> {
  const permission = guardRole(role, "repair.submit");
  if (!permission.ok) return permission;
  if (workOrder.status !== "in_progress" && workOrder.status !== "rework_required") {
    return failure("INVALID_STATE", "Work order is not ready for repair submission.");
  }
  const unresolved = workOrder.issues.filter((issue) => issue.status === "pending");
  if (unresolved.length > 0) {
    return failure("UNRESOLVED_ISSUES", "Resolve new repair issues before submission.", {
      details: { issueIds: unresolved.map((issue) => issue.id) },
    });
  }
  const missing: Array<{ itemId: string; stage: "pre" | "post" }> = [];
  for (const item of workOrder.items) {
    if (!evidenceCoversItem(workOrder.evidence, item.id, "pre")) {
      missing.push({ itemId: item.id, stage: "pre" });
    }
    if (!evidenceCoversItem(workOrder.evidence, item.id, "post", workOrder.latestReworkAt)) {
      missing.push({ itemId: item.id, stage: "post" });
    }
  }
  if (missing.length > 0) {
    return failure("MISSING_EVIDENCE", "Every repair row needs before and after evidence.", {
      details: { missing },
    });
  }
  return success(true);
}

export function submitRepair(
  role: Role,
  workOrder: WorkOrder,
  submittedAt: string,
): DomainResult<WorkOrder> {
  const guard = validateRepairSubmission(role, workOrder);
  if (!guard.ok) return guard;
  return success({
    ...workOrder,
    status: "awaiting_acceptance",
    submittedAt,
    items: workOrder.items.map((item) => ({ ...item, status: "submitted" })),
  });
}

export function reviewRepair(
  role: Role,
  workOrder: WorkOrder,
  review: AcceptanceDecision,
  reviewedAt: string,
): DomainResult<WorkOrder> {
  const action = review.decision === "accept" ? "acceptance.accept" : "acceptance.rework";
  const permission = guardRole(role, action);
  if (!permission.ok) return permission;
  if (workOrder.status !== "awaiting_acceptance") {
    return failure("INVALID_STATE", "Only submitted repairs can be reviewed.");
  }
  if (review.decision === "accept") {
    if (!nonBlank(review.signature)) {
      return failure("INVALID_INPUT", "Acceptance requires a signature.", {
        field: "signature",
      });
    }
    return success({
      ...workOrder,
      status: "accepted",
      acceptedAt: reviewedAt,
      items: workOrder.items.map((item) => ({ ...item, status: "accepted" })),
      acceptanceHistory: [
        ...workOrder.acceptanceHistory,
        { decision: "accept", reviewedAt, signature: review.signature.trim() },
      ],
    });
  }
  if (!nonBlank(review.reason)) {
    return failure("INVALID_INPUT", "Rework requires a reason.", { field: "reason" });
  }
  return success({
    ...workOrder,
    status: "rework_required",
    latestReworkAt: reviewedAt,
    items: workOrder.items.map((item) => ({ ...item, status: "rework_required" })),
    acceptanceHistory: [
      ...workOrder.acceptanceHistory,
      { decision: "rework", reviewedAt, reason: review.reason.trim() },
    ],
  });
}

/** Helper for adapters that need the operational system status after a workflow event. */
export function systemStatusForWorkOrder(
  status: WorkOrder["status"],
): "work_ordered" | "under_repair" | "awaiting_signoff" | "operational" {
  if (status === "open") return "work_ordered";
  if (status === "awaiting_acceptance") return "awaiting_signoff";
  if (status === "accepted") return "operational";
  return "under_repair";
}

export function reportItemLineValue(item: ReportItem): DomainResult<number> {
  return calculateLineValueTetri(item.quantity, item.unitPriceTetri);
}

