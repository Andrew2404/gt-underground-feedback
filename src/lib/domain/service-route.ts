import { failure, success, type DomainResult } from "./result";
import type { Role } from "./types";

export type UploadStatus = "initiated" | "uploading" | "ready" | "failed";

export interface InspectionEvidenceRef {
  readonly id: string;
  readonly uploadStatus: UploadStatus;
}

export type GtVerificationDecision = "pending" | "confirmed" | "denied";
export type MunicipalRepairRequestStatus =
  | "submitted"
  | "verifying"
  | "verified"
  | "closed_no_work";

export interface MunicipalFaultRequestInput {
  readonly id: string;
  readonly locationId: string;
  readonly systemId: string;
  /** The physical order of this system along the street. */
  readonly routeSequence: number;
  readonly catalogItemId: string;
  readonly quantity: number;
  readonly inspectionEvidence: readonly InspectionEvidenceRef[];
  readonly note?: string;
}

export interface MunicipalFaultRequestLine extends MunicipalFaultRequestInput {
  readonly verificationDecision: GtVerificationDecision;
  readonly verificationReason?: string;
  readonly verifiedAt?: string;
}

export interface MunicipalRepairRequest {
  readonly id: string;
  readonly streetId: string;
  readonly status: MunicipalRepairRequestStatus;
  readonly submittedAt: string;
  readonly verificationStartedAt?: string;
  readonly verificationCompletedAt?: string;
  readonly lines: readonly MunicipalFaultRequestLine[];
}

export type RouteTaskStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "rework_required";
export type RouteCheckpointStatus =
  | "pending"
  | "in_progress"
  | "blocked"
  | "completed"
  | "rework_required"
  | "accepted";
export type ServiceRouteStatus =
  | "materials_pending"
  | "ready_to_schedule"
  | "scheduled"
  | "in_progress"
  | "paused"
  | "awaiting_acceptance"
  | "rework_required"
  | "accepted"
  | "cancelled";

export interface RouteRepairTask {
  readonly id: string;
  readonly requestLineId: string;
  readonly catalogItemId: string;
  readonly quantity: number;
  readonly status: RouteTaskStatus;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly reworkRequestedAt?: string;
}

export type CheckpointBlockReason =
  | "access_blocked"
  | "system_unavailable"
  | "parts_shortage"
  | "safety"
  | "other";

export interface RouteCheckpoint {
  readonly id: string;
  readonly locationId: string;
  readonly systemId: string;
  readonly sequence: number;
  readonly status: RouteCheckpointStatus;
  readonly tasks: readonly RouteRepairTask[];
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly blockedAt?: string;
  readonly blockedReason?: CheckpointBlockReason;
  readonly blockedNote?: string;
}

export type MaterialSource = "stock" | "purchase";
export type MaterialPlanStatus =
  | "awaiting_municipality_confirmation"
  | "awaiting_service_receipt"
  | "partially_received"
  | "materials_ready"
  | "revision_required";

export interface MaterialAllocation {
  readonly catalogItemId: string;
  readonly requiredQuantity: number;
  readonly fromStockQuantity: number;
  readonly purchaseQuantity: number;
}

export interface PurchaseOrderSnapshot {
  readonly number: string;
  readonly status: "pending_confirmation" | "confirmed" | "rejected";
  readonly decidedAt?: string;
  readonly decisionReason?: string;
}

export interface MaterialReceiptLine {
  readonly catalogItemId: string;
  readonly source: MaterialSource;
  readonly quantity: number;
}

export interface MaterialReceipt {
  readonly id: string;
  readonly receivedAt: string;
  readonly lines: readonly MaterialReceiptLine[];
}

export interface MaterialPlan {
  readonly id: string;
  readonly revision: number;
  readonly status: MaterialPlanStatus;
  readonly createdAt: string;
  readonly stockInvoiceNumber?: string;
  readonly purchaseOrder?: PurchaseOrderSnapshot;
  readonly allocations: readonly MaterialAllocation[];
  readonly receipts: readonly MaterialReceipt[];
}

export type RouteEvidenceStage = "pre" | "post";

export interface RouteEvidence {
  readonly id: string;
  readonly checkpointId: string;
  readonly taskIds: readonly string[];
  readonly stage: RouteEvidenceStage;
  readonly uploadStatus: UploadStatus;
  readonly capturedAt: string;
}

export type EarlyEndReason =
  | "rain"
  | "extreme_weather"
  | "equipment_failure"
  | "vehicle_failure"
  | "parts_shortage"
  | "access_blocked"
  | "safety"
  | "daylight"
  | "other";

export interface RouteRun {
  readonly id: string;
  readonly status: "active" | "ended_early" | "completed";
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly checkpointVisitIds: readonly string[];
  readonly earlyEndReason?: EarlyEndReason;
  readonly earlyEndNote?: string;
}

export interface RouteAcceptanceEvent {
  readonly id: string;
  readonly checkpointId: string;
  readonly decision: "accept" | "rework";
  readonly signatureName: string;
  readonly reason?: string;
  readonly decidedAt: string;
}

export interface ServiceRoute {
  readonly id: string;
  readonly requestId: string;
  readonly streetId: string;
  readonly status: ServiceRouteStatus;
  /** Multiple related part types may be executed in the same street run. */
  readonly targetCatalogItemIds: readonly string[];
  readonly checkpoints: readonly RouteCheckpoint[];
  /** Rejected plans remain here as an audit history; the final entry is active. */
  readonly materialPlans: readonly MaterialPlan[];
  readonly evidence: readonly RouteEvidence[];
  readonly runs: readonly RouteRun[];
  readonly activeRunId?: string;
  readonly scheduledFor?: string;
  readonly scheduledAt?: string;
  readonly nextScheduledFor?: string;
  readonly submittedForAcceptanceAt?: string;
  readonly acceptedAt?: string;
  readonly acceptanceHistory: readonly RouteAcceptanceEvent[];
}

function nonBlank(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

function validTimestamp(value: string): boolean {
  return nonBlank(value) && Number.isFinite(Date.parse(value));
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function nonNegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function quantitiesEqual(left: number, right: number): boolean {
  return Math.abs(left - right) < 1e-9;
}

function requireRole(role: Role, expected: Role, action: string): DomainResult<true> {
  return role === expected
    ? success(true)
    : failure("FORBIDDEN", `${role} cannot ${action}.`, {
        details: { role, expectedRole: expected, action },
      });
}

function requireTimestamp(value: string, field: string): DomainResult<true> {
  return validTimestamp(value)
    ? success(true)
    : failure("INVALID_INPUT", `${field} must be a valid timestamp.`, { field });
}

export function submitMunicipalRepairRequest(input: {
  readonly role: Role;
  readonly requestId: string;
  readonly streetId: string;
  readonly submittedAt: string;
  readonly lines: readonly MunicipalFaultRequestInput[];
}): DomainResult<MunicipalRepairRequest> {
  const permission = requireRole(
    input.role,
    "municipality_inspector",
    "submit a municipal repair request",
  );
  if (!permission.ok) return permission;
  if (!nonBlank(input.requestId) || !nonBlank(input.streetId)) {
    return failure("INVALID_INPUT", "Request and street IDs are required.");
  }
  const timestamp = requireTimestamp(input.submittedAt, "submittedAt");
  if (!timestamp.ok) return timestamp;
  if (input.lines.length === 0) {
    return failure("INVALID_INPUT", "A street request needs at least one fault line.");
  }

  const ids = new Set<string>();
  const systemCatalogPairs = new Set<string>();
  const sequenceOwners = new Map<number, string>();
  const systemPositions = new Map<string, string>();
  for (const line of input.lines) {
    if (!nonBlank(line.id) || !nonBlank(line.locationId) || !nonBlank(line.systemId)) {
      return failure("INVALID_INPUT", "Every request line needs IDs.", {
        details: { lineId: line.id },
      });
    }
    if (!nonBlank(line.catalogItemId) || !positive(line.quantity)) {
      return failure("INVALID_INPUT", "Every request line needs a part and positive quantity.", {
        details: { lineId: line.id },
      });
    }
    if (!Number.isInteger(line.routeSequence) || line.routeSequence < 1) {
      return failure("INVALID_INPUT", "Route sequence must be a positive integer.", {
        details: { lineId: line.id },
      });
    }
    if (ids.has(line.id)) {
      return failure("INVALID_INPUT", `Duplicate request line ${line.id}.`);
    }
    ids.add(line.id);
    const pair = `${line.systemId}\u0000${line.catalogItemId}`;
    if (systemCatalogPairs.has(pair)) {
      return failure("INVALID_INPUT", "A system cannot repeat the same requested part.", {
        details: { lineId: line.id, systemId: line.systemId },
      });
    }
    systemCatalogPairs.add(pair);
    const sequenceOwner = sequenceOwners.get(line.routeSequence);
    if (sequenceOwner && sequenceOwner !== line.systemId) {
      return failure("INVALID_INPUT", "Each street position can identify only one system.", {
        details: { routeSequence: line.routeSequence },
      });
    }
    sequenceOwners.set(line.routeSequence, line.systemId);
    const position = `${line.locationId}\u0000${line.routeSequence}`;
    const existingPosition = systemPositions.get(line.systemId);
    if (existingPosition && existingPosition !== position) {
      return failure("INVALID_INPUT", "A system must keep one location and street position.", {
        details: { systemId: line.systemId },
      });
    }
    systemPositions.set(line.systemId, position);
    if (!line.inspectionEvidence.some((evidence) => evidence.uploadStatus === "ready")) {
      return failure(
        "MISSING_EVIDENCE",
        "Every requested fault needs at least one uploaded inspection video or photo.",
        { details: { lineId: line.id } },
      );
    }
  }

  return success({
    id: input.requestId,
    streetId: input.streetId,
    status: "submitted",
    submittedAt: input.submittedAt,
    lines: input.lines.map((line) => ({
      ...line,
      verificationDecision: "pending",
    })),
  });
}

export function startGtServiceVerification(
  role: Role,
  request: MunicipalRepairRequest,
  startedAt: string,
): DomainResult<MunicipalRepairRequest> {
  const permission = requireRole(role, "gt_service", "start GT field verification");
  if (!permission.ok) return permission;
  if (request.status !== "submitted") {
    return failure("INVALID_STATE", "Only a submitted request can enter GT verification.");
  }
  const timestamp = requireTimestamp(startedAt, "startedAt");
  if (!timestamp.ok) return timestamp;
  return success({
    ...request,
    status: "verifying",
    verificationStartedAt: startedAt,
  });
}

export function verifyMunicipalFault(input: {
  readonly role: Role;
  readonly request: MunicipalRepairRequest;
  readonly lineId: string;
  readonly decision: Exclude<GtVerificationDecision, "pending">;
  readonly verifiedAt: string;
  readonly reason?: string;
}): DomainResult<MunicipalRepairRequest> {
  const permission = requireRole(input.role, "gt_service", "verify a requested fault");
  if (!permission.ok) return permission;
  if (input.request.status !== "verifying") {
    return failure("INVALID_STATE", "Faults can be verified only during GT field verification.");
  }
  const timestamp = requireTimestamp(input.verifiedAt, "verifiedAt");
  if (!timestamp.ok) return timestamp;
  const line = input.request.lines.find((candidate) => candidate.id === input.lineId);
  if (!line) return failure("NOT_FOUND", `Request line ${input.lineId} was not found.`);
  if (input.decision === "denied" && !nonBlank(input.reason)) {
    return failure("INVALID_INPUT", "A denied fault requires a field reason.", {
      field: "reason",
    });
  }
  return success({
    ...input.request,
    lines: input.request.lines.map((candidate) =>
      candidate.id === input.lineId
        ? {
            ...candidate,
            verificationDecision: input.decision,
            verificationReason: input.reason,
            verifiedAt: input.verifiedAt,
          }
        : candidate,
    ),
  });
}

export function finalizeGtServiceVerification(
  role: Role,
  request: MunicipalRepairRequest,
  completedAt: string,
): DomainResult<MunicipalRepairRequest> {
  const permission = requireRole(role, "gt_service", "finish GT field verification");
  if (!permission.ok) return permission;
  if (request.status !== "verifying") {
    return failure("INVALID_STATE", "The request is not in GT field verification.");
  }
  const timestamp = requireTimestamp(completedAt, "completedAt");
  if (!timestamp.ok) return timestamp;
  const pending = request.lines.filter((line) => line.verificationDecision === "pending");
  if (pending.length > 0) {
    return failure("INCOMPLETE_VERIFICATION", "GT Service must confirm or deny every fault.", {
      details: { pendingLineIds: pending.map((line) => line.id) },
    });
  }
  const hasConfirmedWork = request.lines.some(
    (line) => line.verificationDecision === "confirmed",
  );
  return success({
    ...request,
    status: hasConfirmedWork ? "verified" : "closed_no_work",
    verificationCompletedAt: completedAt,
  });
}

export function createServiceRouteFromRequest(input: {
  readonly role: Role;
  readonly routeId: string;
  readonly request: MunicipalRepairRequest;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_office", "create a service route");
  if (!permission.ok) return permission;
  if (input.request.status !== "verified") {
    return failure("INVALID_STATE", "Only a GT-verified request can become a service route.");
  }
  if (!nonBlank(input.routeId)) {
    return failure("INVALID_INPUT", "Route ID is required.", { field: "routeId" });
  }
  const confirmed = input.request.lines.filter(
    (line) => line.verificationDecision === "confirmed",
  );
  if (confirmed.length === 0) {
    return failure("INVALID_INPUT", "A service route needs at least one confirmed repair.");
  }

  const grouped = new Map<string, RouteCheckpoint>();
  for (const line of confirmed) {
    const key = `${line.routeSequence}\u0000${line.locationId}\u0000${line.systemId}`;
    const task: RouteRepairTask = {
      id: `${input.routeId}:task:${line.id}`,
      requestLineId: line.id,
      catalogItemId: line.catalogItemId,
      quantity: line.quantity,
      status: "pending",
    };
    const existing = grouped.get(key);
    if (existing) {
      grouped.set(key, { ...existing, tasks: [...existing.tasks, task] });
    } else {
      grouped.set(key, {
        id: `${input.routeId}:checkpoint:${line.routeSequence}`,
        locationId: line.locationId,
        systemId: line.systemId,
        sequence: line.routeSequence,
        status: "pending",
        tasks: [task],
      });
    }
  }
  const checkpoints = [...grouped.values()].sort((left, right) => left.sequence - right.sequence);
  return success({
    id: input.routeId,
    requestId: input.request.id,
    streetId: input.request.streetId,
    status: "materials_pending",
    targetCatalogItemIds: [
      ...new Set(confirmed.map((line) => line.catalogItemId)),
    ],
    checkpoints,
    materialPlans: [],
    evidence: [],
    runs: [],
    acceptanceHistory: [],
  });
}

export function materialRequirements(route: ServiceRoute): readonly {
  readonly catalogItemId: string;
  readonly quantity: number;
}[] {
  const totals = new Map<string, number>();
  for (const checkpoint of route.checkpoints) {
    for (const task of checkpoint.tasks) {
      totals.set(task.catalogItemId, (totals.get(task.catalogItemId) ?? 0) + task.quantity);
    }
  }
  return [...totals].map(([catalogItemId, quantity]) => ({ catalogItemId, quantity }));
}

function currentMaterialPlan(route: ServiceRoute): MaterialPlan | undefined {
  return route.materialPlans.at(-1);
}

function replaceCurrentMaterialPlan(route: ServiceRoute, plan: MaterialPlan): ServiceRoute {
  return {
    ...route,
    materialPlans: route.materialPlans.map((candidate, index) =>
      index === route.materialPlans.length - 1 ? plan : candidate,
    ),
  };
}

export function planRouteMaterials(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly planId: string;
  readonly createdAt: string;
  readonly stockInvoiceNumber?: string;
  readonly purchaseOrderNumber?: string;
  readonly allocations: readonly {
    readonly catalogItemId: string;
    readonly fromStockQuantity: number;
    readonly purchaseQuantity: number;
  }[];
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_office", "plan route materials");
  if (!permission.ok) return permission;
  if (input.route.status !== "materials_pending") {
    return failure("INVALID_STATE", "Materials can be planned only before route scheduling.");
  }
  const activePlan = currentMaterialPlan(input.route);
  if (activePlan && activePlan.status !== "revision_required") {
    return failure("INVALID_STATE", "The active material plan is not open for revision.");
  }
  if (!nonBlank(input.planId)) {
    return failure("INVALID_INPUT", "Material plan ID is required.");
  }
  if (input.route.materialPlans.some((plan) => plan.id === input.planId)) {
    return failure("INVALID_INPUT", `Material plan ${input.planId} already exists.`);
  }
  const timestamp = requireTimestamp(input.createdAt, "createdAt");
  if (!timestamp.ok) return timestamp;

  const requirements = new Map(
    materialRequirements(input.route).map((requirement) => [
      requirement.catalogItemId,
      requirement.quantity,
    ]),
  );
  const allocationIds = new Set<string>();
  for (const allocation of input.allocations) {
    if (allocationIds.has(allocation.catalogItemId)) {
      return failure("INVALID_INPUT", `Duplicate allocation for ${allocation.catalogItemId}.`);
    }
    allocationIds.add(allocation.catalogItemId);
    const required = requirements.get(allocation.catalogItemId);
    if (required === undefined) {
      return failure("INVALID_INPUT", `Part ${allocation.catalogItemId} is not required by the route.`);
    }
    if (
      !nonNegative(allocation.fromStockQuantity) ||
      !nonNegative(allocation.purchaseQuantity) ||
      !quantitiesEqual(allocation.fromStockQuantity + allocation.purchaseQuantity, required)
    ) {
      return failure(
        "INVALID_INPUT",
        "Stock plus purchase quantities must exactly cover each required part.",
        { details: { catalogItemId: allocation.catalogItemId, required } },
      );
    }
  }
  const missing = [...requirements.keys()].filter((id) => !allocationIds.has(id));
  if (missing.length > 0) {
    return failure("INVALID_INPUT", "Every required part needs a stock/purchase allocation.", {
      details: { missingCatalogItemIds: missing },
    });
  }

  const hasStock = input.allocations.some((line) => line.fromStockQuantity > 0);
  const hasPurchase = input.allocations.some((line) => line.purchaseQuantity > 0);
  if (hasStock !== nonBlank(input.stockInvoiceNumber)) {
    return failure(
      "INVALID_INPUT",
      hasStock
        ? "An issued stock invoice number is required for in-stock parts."
        : "A stock invoice must not be attached when no stock is allocated.",
      { field: "stockInvoiceNumber" },
    );
  }
  if (hasPurchase !== nonBlank(input.purchaseOrderNumber)) {
    return failure(
      "INVALID_INPUT",
      hasPurchase
        ? "A purchase order number is required for missing parts."
        : "A purchase order must not be attached when nothing needs purchasing.",
      { field: "purchaseOrderNumber" },
    );
  }

  const plan: MaterialPlan = {
    id: input.planId,
    revision: input.route.materialPlans.length + 1,
    status: hasPurchase
      ? "awaiting_municipality_confirmation"
      : "awaiting_service_receipt",
    createdAt: input.createdAt,
    stockInvoiceNumber: input.stockInvoiceNumber?.trim(),
    purchaseOrder: hasPurchase
      ? { number: input.purchaseOrderNumber!.trim(), status: "pending_confirmation" }
      : undefined,
    allocations: input.allocations.map((allocation) => ({
      ...allocation,
      requiredQuantity: requirements.get(allocation.catalogItemId)!,
    })),
    receipts: [],
  };
  return success({
    ...input.route,
    materialPlans: [...input.route.materialPlans, plan],
  });
}

export function decideRoutePurchaseOrder(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly decision: "confirm" | "reject";
  readonly decidedAt: string;
  readonly reason?: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(
    input.role,
    "municipality_office",
    "decide a route purchase order",
  );
  if (!permission.ok) return permission;
  const plan = currentMaterialPlan(input.route);
  if (!plan || plan.status !== "awaiting_municipality_confirmation" || !plan.purchaseOrder) {
    return failure("INVALID_STATE", "No purchase order is awaiting Tbilservice confirmation.");
  }
  const timestamp = requireTimestamp(input.decidedAt, "decidedAt");
  if (!timestamp.ok) return timestamp;
  if (input.decision === "reject" && !nonBlank(input.reason)) {
    return failure("INVALID_INPUT", "A rejected purchase order requires a reason.", {
      field: "reason",
    });
  }
  const updated: MaterialPlan = {
    ...plan,
    status:
      input.decision === "confirm" ? "awaiting_service_receipt" : "revision_required",
    purchaseOrder: {
      ...plan.purchaseOrder,
      status: input.decision === "confirm" ? "confirmed" : "rejected",
      decidedAt: input.decidedAt,
      decisionReason: input.reason,
    },
  };
  return success(replaceCurrentMaterialPlan(input.route, updated));
}

function receivedQuantity(
  plan: MaterialPlan,
  catalogItemId: string,
  source: MaterialSource,
): number {
  return plan.receipts.reduce(
    (total, receipt) =>
      total +
      receipt.lines
        .filter((line) => line.catalogItemId === catalogItemId && line.source === source)
        .reduce((subtotal, line) => subtotal + line.quantity, 0),
    0,
  );
}

function materialPlanIsFullyReceived(plan: MaterialPlan): boolean {
  return plan.allocations.every(
    (allocation) =>
      quantitiesEqual(
        receivedQuantity(plan, allocation.catalogItemId, "stock"),
        allocation.fromStockQuantity,
      ) &&
      quantitiesEqual(
        receivedQuantity(plan, allocation.catalogItemId, "purchase"),
        allocation.purchaseQuantity,
      ),
  );
}

export function recordRouteMaterialReceipt(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly receipt: MaterialReceipt;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "receive route materials");
  if (!permission.ok) return permission;
  const plan = currentMaterialPlan(input.route);
  if (
    !plan ||
    !["awaiting_service_receipt", "partially_received"].includes(plan.status)
  ) {
    return failure(
      "INVALID_STATE",
      "Materials can be received only after any purchase order is confirmed.",
    );
  }
  if (!nonBlank(input.receipt.id) || input.receipt.lines.length === 0) {
    return failure("INVALID_INPUT", "A material receipt needs an ID and at least one line.");
  }
  if (input.route.materialPlans.some((candidate) => candidate.receipts.some(
    (receipt) => receipt.id === input.receipt.id,
  ))) {
    return failure("INVALID_INPUT", `Material receipt ${input.receipt.id} already exists.`);
  }
  const timestamp = requireTimestamp(input.receipt.receivedAt, "receivedAt");
  if (!timestamp.ok) return timestamp;
  const receiptKeys = new Set<string>();
  for (const line of input.receipt.lines) {
    const key = `${line.catalogItemId}\u0000${line.source}`;
    if (receiptKeys.has(key) || !positive(line.quantity)) {
      return failure("INVALID_INPUT", "Receipt lines must be unique and have positive quantity.", {
        details: { catalogItemId: line.catalogItemId, source: line.source },
      });
    }
    receiptKeys.add(key);
    const allocation = plan.allocations.find(
      (candidate) => candidate.catalogItemId === line.catalogItemId,
    );
    if (!allocation) {
      return failure("INVALID_INPUT", `Part ${line.catalogItemId} is not in the active plan.`);
    }
    const allowed =
      line.source === "stock"
        ? allocation.fromStockQuantity
        : allocation.purchaseQuantity;
    const alreadyReceived = receivedQuantity(plan, line.catalogItemId, line.source);
    if (alreadyReceived + line.quantity > allowed + 1e-9) {
      return failure("INVALID_INPUT", "A receipt cannot exceed its planned source quantity.", {
        details: { catalogItemId: line.catalogItemId, source: line.source, allowed },
      });
    }
  }

  const withReceipt: MaterialPlan = {
    ...plan,
    receipts: [...plan.receipts, input.receipt],
  };
  const fullyReceived = materialPlanIsFullyReceived(withReceipt);
  const updatedPlan: MaterialPlan = {
    ...withReceipt,
    status: fullyReceived ? "materials_ready" : "partially_received",
  };
  const route = replaceCurrentMaterialPlan(input.route, updatedPlan);
  return success({
    ...route,
    status: fullyReceived ? "ready_to_schedule" : route.status,
  });
}

export function scheduleServiceRoute(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly scheduledFor: string;
  readonly scheduledAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "schedule a service route");
  if (!permission.ok) return permission;
  if (![
    "ready_to_schedule",
    "paused",
    "rework_required",
  ].includes(input.route.status)) {
    return failure("INVALID_STATE", "This route is not ready to be scheduled.");
  }
  const scheduledFor = requireTimestamp(input.scheduledFor, "scheduledFor");
  if (!scheduledFor.ok) return scheduledFor;
  const scheduledAt = requireTimestamp(input.scheduledAt, "scheduledAt");
  if (!scheduledAt.ok) return scheduledAt;
  return success({
    ...input.route,
    status: "scheduled",
    scheduledFor: input.scheduledFor,
    scheduledAt: input.scheduledAt,
    nextScheduledFor: undefined,
  });
}

export function startServiceRouteRun(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly runId: string;
  readonly startedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "start a service route run");
  if (!permission.ok) return permission;
  if (input.route.status !== "scheduled" || input.route.activeRunId) {
    return failure("INVALID_STATE", "Only a scheduled route without an active run can start.");
  }
  if (!nonBlank(input.runId) || input.route.runs.some((run) => run.id === input.runId)) {
    return failure("INVALID_INPUT", "Run ID must be present and unique.", { field: "runId" });
  }
  const timestamp = requireTimestamp(input.startedAt, "startedAt");
  if (!timestamp.ok) return timestamp;
  const hasActionableCheckpoint = input.route.checkpoints.some((checkpoint) =>
    ["pending", "blocked", "rework_required"].includes(checkpoint.status),
  );
  if (!hasActionableCheckpoint) {
    return failure("INVALID_STATE", "The route has no remaining checkpoint to execute.");
  }
  return success({
    ...input.route,
    status: "in_progress",
    activeRunId: input.runId,
    runs: [
      ...input.route.runs,
      {
        id: input.runId,
        status: "active",
        startedAt: input.startedAt,
        checkpointVisitIds: [],
      },
    ],
  });
}

function activeRun(route: ServiceRoute): RouteRun | undefined {
  return route.runs.find((run) => run.id === route.activeRunId && run.status === "active");
}

function replaceActiveRun(route: ServiceRoute, run: RouteRun): ServiceRoute {
  return {
    ...route,
    runs: route.runs.map((candidate) => (candidate.id === run.id ? run : candidate)),
  };
}

export function startRouteCheckpoint(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly checkpointId: string;
  readonly startedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "start a route checkpoint");
  if (!permission.ok) return permission;
  const run = activeRun(input.route);
  if (input.route.status !== "in_progress" || !run) {
    return failure("INVALID_STATE", "A checkpoint needs an active service run.");
  }
  if (input.route.checkpoints.some((checkpoint) => checkpoint.status === "in_progress")) {
    return failure("INVALID_STATE", "Finish or block the current system before opening another.");
  }
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.checkpointId,
  );
  if (!checkpoint) return failure("NOT_FOUND", `Checkpoint ${input.checkpointId} was not found.`);
  if (![
    "pending",
    "blocked",
    "rework_required",
  ].includes(checkpoint.status)) {
    return failure("INVALID_STATE", "This checkpoint is not available for repair.");
  }
  const timestamp = requireTimestamp(input.startedAt, "startedAt");
  if (!timestamp.ok) return timestamp;
  const updatedRun: RouteRun = {
    ...run,
    checkpointVisitIds: [...run.checkpointVisitIds, checkpoint.id],
  };
  const route = replaceActiveRun(input.route, updatedRun);
  return success({
    ...route,
    checkpoints: route.checkpoints.map((candidate) =>
      candidate.id === checkpoint.id
        ? {
            ...candidate,
            status: "in_progress",
            startedAt: input.startedAt,
            blockedAt: undefined,
            blockedReason: undefined,
            blockedNote: undefined,
            tasks: candidate.tasks.map((task) =>
              task.status === "completed"
                ? task
                : { ...task, status: "in_progress", startedAt: input.startedAt },
            ),
          }
        : candidate,
    ),
  });
}

export function addRouteEvidence(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly evidence: RouteEvidence;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "add route evidence");
  if (!permission.ok) return permission;
  if (input.route.status !== "in_progress" || !activeRun(input.route)) {
    return failure("INVALID_STATE", "Evidence can be added only during an active route run.");
  }
  if (!nonBlank(input.evidence.id) || input.route.evidence.some(
    (evidence) => evidence.id === input.evidence.id,
  )) {
    return failure("INVALID_INPUT", "Evidence ID must be present and unique.");
  }
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.evidence.checkpointId,
  );
  if (!checkpoint || checkpoint.status !== "in_progress") {
    return failure("INVALID_STATE", "Evidence must belong to the active system checkpoint.");
  }
  if (input.evidence.taskIds.length === 0) {
    return failure("INVALID_INPUT", "Evidence must cover at least one repair task.");
  }
  const taskIds = new Set(checkpoint.tasks.map((task) => task.id));
  if (
    new Set(input.evidence.taskIds).size !== input.evidence.taskIds.length ||
    input.evidence.taskIds.some((taskId) => !taskIds.has(taskId))
  ) {
    return failure("INVALID_INPUT", "Evidence can cover only unique tasks in its checkpoint.");
  }
  const timestamp = requireTimestamp(input.evidence.capturedAt, "capturedAt");
  if (!timestamp.ok) return timestamp;
  return success({
    ...input.route,
    evidence: [...input.route.evidence, input.evidence],
  });
}

export function updateRouteEvidenceUploadStatus(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly evidenceId: string;
  readonly uploadStatus: UploadStatus;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "update evidence upload state");
  if (!permission.ok) return permission;
  const evidence = input.route.evidence.find((candidate) => candidate.id === input.evidenceId);
  if (!evidence) return failure("NOT_FOUND", `Evidence ${input.evidenceId} was not found.`);
  const transitions: Readonly<Record<UploadStatus, readonly UploadStatus[]>> = {
    initiated: ["uploading", "failed"],
    uploading: ["ready", "failed"],
    failed: ["uploading"],
    ready: [],
  };
  if (!transitions[evidence.uploadStatus].includes(input.uploadStatus)) {
    return failure("INVALID_STATE", "Invalid evidence upload transition.", {
      details: { from: evidence.uploadStatus, to: input.uploadStatus },
    });
  }
  return success({
    ...input.route,
    evidence: input.route.evidence.map((candidate) =>
      candidate.id === input.evidenceId
        ? { ...candidate, uploadStatus: input.uploadStatus }
        : candidate,
    ),
  });
}

function evidenceCoversTask(
  evidence: readonly RouteEvidence[],
  taskId: string,
  stage: RouteEvidenceStage,
  after?: string,
): boolean {
  const afterTime = after ? Date.parse(after) : Number.NEGATIVE_INFINITY;
  return evidence.some(
    (item) =>
      item.stage === stage &&
      item.uploadStatus === "ready" &&
      item.taskIds.includes(taskId) &&
      Date.parse(item.capturedAt) >= afterTime,
  );
}

export function completeRouteRepairTask(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly checkpointId: string;
  readonly taskId: string;
  readonly completedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "complete a route repair task");
  if (!permission.ok) return permission;
  if (input.route.status !== "in_progress" || !activeRun(input.route)) {
    return failure("INVALID_STATE", "Repair completion needs an active route run.");
  }
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.checkpointId,
  );
  if (!checkpoint) return failure("NOT_FOUND", `Checkpoint ${input.checkpointId} was not found.`);
  if (checkpoint.status !== "in_progress") {
    return failure("INVALID_STATE", "The system checkpoint is not active.");
  }
  const task = checkpoint.tasks.find((candidate) => candidate.id === input.taskId);
  if (!task) return failure("NOT_FOUND", `Repair task ${input.taskId} was not found.`);
  if (task.status !== "in_progress") {
    return failure("INVALID_STATE", "The repair task is not in progress.");
  }
  const timestamp = requireTimestamp(input.completedAt, "completedAt");
  if (!timestamp.ok) return timestamp;
  const evidence = input.route.evidence.filter(
    (item) => item.checkpointId === checkpoint.id,
  );
  const after = task.reworkRequestedAt;
  if (
    !evidenceCoversTask(evidence, task.id, "pre", after) ||
    !evidenceCoversTask(evidence, task.id, "post", after)
  ) {
    return failure(
      "MISSING_EVIDENCE",
      "A completed repair needs ready pre- and post-repair evidence.",
      { details: { checkpointId: checkpoint.id, taskId: task.id, after } },
    );
  }
  return success({
    ...input.route,
    checkpoints: input.route.checkpoints.map((candidate) =>
      candidate.id === checkpoint.id
        ? {
            ...candidate,
            tasks: candidate.tasks.map((item) =>
              item.id === task.id
                ? { ...item, status: "completed", completedAt: input.completedAt }
                : item,
            ),
          }
        : candidate,
    ),
  });
}

export function completeRouteCheckpoint(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly checkpointId: string;
  readonly completedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "complete a route checkpoint");
  if (!permission.ok) return permission;
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.checkpointId,
  );
  if (!checkpoint) return failure("NOT_FOUND", `Checkpoint ${input.checkpointId} was not found.`);
  if (input.route.status !== "in_progress" || checkpoint.status !== "in_progress") {
    return failure("INVALID_STATE", "The system checkpoint is not active.");
  }
  const incomplete = checkpoint.tasks.filter((task) => task.status !== "completed");
  if (incomplete.length > 0) {
    return failure("UNRESOLVED_ISSUES", "Every requested part at this system must be completed.", {
      details: { taskIds: incomplete.map((task) => task.id) },
    });
  }
  const timestamp = requireTimestamp(input.completedAt, "completedAt");
  if (!timestamp.ok) return timestamp;
  return success({
    ...input.route,
    checkpoints: input.route.checkpoints.map((candidate) =>
      candidate.id === checkpoint.id
        ? { ...candidate, status: "completed", completedAt: input.completedAt }
        : candidate,
    ),
  });
}

function resetOpenTasks(checkpoint: RouteCheckpoint): RouteCheckpoint {
  return {
    ...checkpoint,
    status: "pending",
    tasks: checkpoint.tasks.map((task) =>
      task.status === "in_progress"
        ? {
            ...task,
            status: task.reworkRequestedAt ? "rework_required" : "pending",
          }
        : task,
    ),
  };
}

export function blockRouteCheckpoint(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly checkpointId: string;
  readonly reason: CheckpointBlockReason;
  readonly blockedAt: string;
  readonly note?: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "block a route checkpoint");
  if (!permission.ok) return permission;
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.checkpointId,
  );
  if (!checkpoint) return failure("NOT_FOUND", `Checkpoint ${input.checkpointId} was not found.`);
  if (input.route.status !== "in_progress" || checkpoint.status !== "in_progress") {
    return failure("INVALID_STATE", "Only the active system checkpoint can be blocked.");
  }
  if (input.reason === "other" && !nonBlank(input.note)) {
    return failure("INVALID_INPUT", "An 'other' block reason needs a short note.", {
      field: "note",
    });
  }
  const timestamp = requireTimestamp(input.blockedAt, "blockedAt");
  if (!timestamp.ok) return timestamp;
  const reset = resetOpenTasks(checkpoint);
  return success({
    ...input.route,
    checkpoints: input.route.checkpoints.map((candidate) =>
      candidate.id === checkpoint.id
        ? {
            ...reset,
            status: "blocked",
            blockedAt: input.blockedAt,
            blockedReason: input.reason,
            blockedNote: input.note,
          }
        : candidate,
    ),
  });
}

export function endServiceRouteRunEarly(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly endedAt: string;
  readonly reason: EarlyEndReason;
  readonly note?: string;
  readonly nextScheduledFor?: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "end a route run early");
  if (!permission.ok) return permission;
  const run = activeRun(input.route);
  if (input.route.status !== "in_progress" || !run) {
    return failure("INVALID_STATE", "There is no active service run to end.");
  }
  if (input.reason === "other" && !nonBlank(input.note)) {
    return failure("INVALID_INPUT", "An 'other' early-end reason needs a short note.", {
      field: "note",
    });
  }
  const endedAt = requireTimestamp(input.endedAt, "endedAt");
  if (!endedAt.ok) return endedAt;
  if (input.nextScheduledFor) {
    const next = requireTimestamp(input.nextScheduledFor, "nextScheduledFor");
    if (!next.ok) return next;
  }
  const hasRemaining = input.route.checkpoints.some(
    (checkpoint) => !["completed", "accepted"].includes(checkpoint.status),
  );
  if (!hasRemaining) {
    return failure("INVALID_STATE", "All checkpoints are complete; submit the route instead.");
  }
  const updatedRun: RouteRun = {
    ...run,
    status: "ended_early",
    endedAt: input.endedAt,
    earlyEndReason: input.reason,
    earlyEndNote: input.note,
  };
  const route = replaceActiveRun(input.route, updatedRun);
  return success({
    ...route,
    status: "paused",
    activeRunId: undefined,
    nextScheduledFor: input.nextScheduledFor,
    checkpoints: route.checkpoints.map((checkpoint) =>
      checkpoint.status === "in_progress" ? resetOpenTasks(checkpoint) : checkpoint,
    ),
  });
}

export function submitServiceRouteForAcceptance(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly submittedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(input.role, "gt_service", "submit a service route");
  if (!permission.ok) return permission;
  const run = activeRun(input.route);
  if (input.route.status !== "in_progress" || !run) {
    return failure("INVALID_STATE", "Only an active service route can be submitted.");
  }
  const unresolved = input.route.checkpoints.filter(
    (checkpoint) => !["completed", "accepted"].includes(checkpoint.status),
  );
  if (unresolved.length > 0) {
    return failure("UNRESOLVED_ISSUES", "Every street checkpoint must be completed.", {
      details: { checkpointIds: unresolved.map((checkpoint) => checkpoint.id) },
    });
  }
  const timestamp = requireTimestamp(input.submittedAt, "submittedAt");
  if (!timestamp.ok) return timestamp;
  const completedRun: RouteRun = {
    ...run,
    status: "completed",
    endedAt: input.submittedAt,
  };
  const route = replaceActiveRun(input.route, completedRun);
  return success({
    ...route,
    status: "awaiting_acceptance",
    activeRunId: undefined,
    submittedForAcceptanceAt: input.submittedAt,
  });
}

export function reviewRouteCheckpoint(input: {
  readonly role: Role;
  readonly route: ServiceRoute;
  readonly eventId: string;
  readonly checkpointId: string;
  readonly decision: "accept" | "rework";
  readonly signatureName: string;
  readonly reason?: string;
  readonly decidedAt: string;
}): DomainResult<ServiceRoute> {
  const permission = requireRole(
    input.role,
    "municipality_inspector",
    "review a repaired route checkpoint",
  );
  if (!permission.ok) return permission;
  if (input.route.status !== "awaiting_acceptance") {
    return failure("INVALID_STATE", "The route is not awaiting Tbilservice inspection.");
  }
  if (!nonBlank(input.eventId) || input.route.acceptanceHistory.some(
    (event) => event.id === input.eventId,
  )) {
    return failure("INVALID_INPUT", "Acceptance event ID must be present and unique.");
  }
  if (!nonBlank(input.signatureName)) {
    return failure("INVALID_INPUT", "The accepting inspector's name is required.", {
      field: "signatureName",
    });
  }
  if (input.decision === "rework" && !nonBlank(input.reason)) {
    return failure("INVALID_INPUT", "Rework requires a clear reason.", { field: "reason" });
  }
  const timestamp = requireTimestamp(input.decidedAt, "decidedAt");
  if (!timestamp.ok) return timestamp;
  const checkpoint = input.route.checkpoints.find(
    (candidate) => candidate.id === input.checkpointId,
  );
  if (!checkpoint) return failure("NOT_FOUND", `Checkpoint ${input.checkpointId} was not found.`);
  if (checkpoint.status !== "completed") {
    return failure("INVALID_STATE", "Only a completed, unreviewed checkpoint can be decided.");
  }

  const checkpoints: readonly RouteCheckpoint[] = input.route.checkpoints.map((candidate) => {
    if (candidate.id !== checkpoint.id) return candidate;
    if (input.decision === "accept") return { ...candidate, status: "accepted" };
    return {
      ...candidate,
      status: "rework_required",
      tasks: candidate.tasks.map((task) => ({
        ...task,
        status: "rework_required",
        reworkRequestedAt: input.decidedAt,
      })),
    };
  });
  const event: RouteAcceptanceEvent = {
    id: input.eventId,
    checkpointId: input.checkpointId,
    decision: input.decision,
    signatureName: input.signatureName.trim(),
    reason: input.reason,
    decidedAt: input.decidedAt,
  };
  if (input.decision === "rework") {
    return success({
      ...input.route,
      status: "rework_required",
      checkpoints,
      acceptanceHistory: [...input.route.acceptanceHistory, event],
    });
  }
  const fullyAccepted = checkpoints.every((candidate) => candidate.status === "accepted");
  return success({
    ...input.route,
    status: fullyAccepted ? "accepted" : "awaiting_acceptance",
    acceptedAt: fullyAccepted ? input.decidedAt : input.route.acceptedAt,
    checkpoints,
    acceptanceHistory: [...input.route.acceptanceHistory, event],
  });
}
