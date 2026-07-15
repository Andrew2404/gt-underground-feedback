import assert from "node:assert/strict";
import test from "node:test";

import {
  addRouteEvidence,
  completeRouteCheckpoint,
  completeRouteRepairTask,
  createServiceRouteFromRequest,
  decideRoutePurchaseOrder,
  endServiceRouteRunEarly,
  finalizeGtServiceVerification,
  materialRequirements,
  planRouteMaterials,
  recordRouteMaterialReceipt,
  reviewRouteCheckpoint,
  scheduleServiceRoute,
  startGtServiceVerification,
  startRouteCheckpoint,
  startServiceRouteRun,
  submitMunicipalRepairRequest,
  submitServiceRouteForAcceptance,
  verifyMunicipalFault,
  type MunicipalRepairRequest,
  type RouteEvidence,
  type ServiceRoute,
} from "../../src/lib/domain/service-route";

function unwrap<T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string },
): T {
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

function expectFailure(
  result: { readonly ok: boolean; readonly code?: string },
  code: string,
): void {
  assert.equal(result.ok, false);
  assert.equal(result.code, code);
}

function submittedRequest(): MunicipalRepairRequest {
  return unwrap(submitMunicipalRepairRequest({
    role: "municipality_inspector",
    requestId: "request-rustaveli",
    streetId: "street-rustaveli",
    submittedAt: "2026-07-01T08:00:00Z",
    lines: [
      {
        id: "fault-1-shock",
        locationId: "loc-1",
        systemId: "sys-1",
        routeSequence: 1,
        catalogItemId: "shock-absorber",
        quantity: 1,
        inspectionEvidence: [{ id: "inspection-1", uploadStatus: "ready" }],
      },
      {
        id: "fault-1-lock",
        locationId: "loc-1",
        systemId: "sys-1",
        routeSequence: 1,
        catalogItemId: "lid-lock",
        quantity: 2,
        inspectionEvidence: [{ id: "inspection-1", uploadStatus: "ready" }],
      },
      {
        id: "fault-2-shock",
        locationId: "loc-2",
        systemId: "sys-2",
        routeSequence: 2,
        catalogItemId: "shock-absorber",
        quantity: 1,
        inspectionEvidence: [{ id: "inspection-2", uploadStatus: "ready" }],
      },
    ],
  }));
}

function verifiedRequest(decisions: readonly ("confirmed" | "denied")[] = [
  "confirmed",
  "confirmed",
  "confirmed",
]): MunicipalRepairRequest {
  let request = unwrap(startGtServiceVerification(
    "gt_service",
    submittedRequest(),
    "2026-07-01T09:00:00Z",
  ));
  request.lines.forEach((line, index) => {
    request = unwrap(verifyMunicipalFault({
      role: "gt_service",
      request,
      lineId: line.id,
      decision: decisions[index]!,
      verifiedAt: `2026-07-01T09:0${index + 1}:00Z`,
      reason: decisions[index] === "denied" ? "No defect found during GT check." : undefined,
    }));
  });
  return unwrap(finalizeGtServiceVerification(
    "gt_service",
    request,
    "2026-07-01T10:00:00Z",
  ));
}

function materialReadyRoute(): ServiceRoute {
  const route = unwrap(createServiceRouteFromRequest({
    role: "gt_office",
    routeId: "route-1",
    request: verifiedRequest(),
  }));
  const planned = unwrap(planRouteMaterials({
    role: "gt_office",
    route,
    planId: "plan-1",
    createdAt: "2026-07-02T08:00:00Z",
    stockInvoiceNumber: "INV-STOCK-1",
    purchaseOrderNumber: "PO-1",
    allocations: [
      {
        catalogItemId: "shock-absorber",
        fromStockQuantity: 1,
        purchaseQuantity: 1,
      },
      {
        catalogItemId: "lid-lock",
        fromStockQuantity: 2,
        purchaseQuantity: 0,
      },
    ],
  }));
  const confirmed = unwrap(decideRoutePurchaseOrder({
    role: "municipality_office",
    route: planned,
    decision: "confirm",
    decidedAt: "2026-07-02T10:00:00Z",
  }));
  const stockReceived = unwrap(recordRouteMaterialReceipt({
    role: "gt_service",
    route: confirmed,
    receipt: {
      id: "receipt-stock",
      receivedAt: "2026-07-03T08:00:00Z",
      lines: [
        { catalogItemId: "shock-absorber", source: "stock", quantity: 1 },
        { catalogItemId: "lid-lock", source: "stock", quantity: 2 },
      ],
    },
  }));
  assert.equal(stockReceived.status, "materials_pending");
  return unwrap(recordRouteMaterialReceipt({
    role: "gt_service",
    route: stockReceived,
    receipt: {
      id: "receipt-purchase",
      receivedAt: "2026-07-05T08:00:00Z",
      lines: [
        { catalogItemId: "shock-absorber", source: "purchase", quantity: 1 },
      ],
    },
  }));
}

function addReadyEvidence(
  route: ServiceRoute,
  checkpointId: string,
  suffix: string,
  capturedAt: string,
): ServiceRoute {
  const checkpoint = route.checkpoints.find((candidate) => candidate.id === checkpointId)!;
  const base: Omit<RouteEvidence, "id" | "stage"> = {
    checkpointId,
    taskIds: checkpoint.tasks.map((task) => task.id),
    uploadStatus: "ready",
    capturedAt,
  };
  const withPre = unwrap(addRouteEvidence({
    role: "gt_service",
    route,
    evidence: { ...base, id: `pre-${suffix}`, stage: "pre" },
  }));
  return unwrap(addRouteEvidence({
    role: "gt_service",
    route: withPre,
    evidence: { ...base, id: `post-${suffix}`, stage: "post" },
  }));
}

function completeActiveCheckpoint(
  route: ServiceRoute,
  checkpointId: string,
  completedAt: string,
): ServiceRoute {
  const taskIds = route.checkpoints.find((checkpoint) => checkpoint.id === checkpointId)!
    .tasks.map((task) => task.id);
  for (const taskId of taskIds) {
    route = unwrap(completeRouteRepairTask({
      role: "gt_service",
      route,
      checkpointId,
      taskId,
      completedAt,
    }));
  }
  return unwrap(completeRouteCheckpoint({
    role: "gt_service",
    route,
    checkpointId,
    completedAt,
  }));
}

test("municipal evidence is mandatory and GT Service confirms or denies every request", () => {
  const missingEvidence = submitMunicipalRepairRequest({
    role: "municipality_inspector",
    requestId: "request-bad",
    streetId: "street-1",
    submittedAt: "2026-07-01T08:00:00Z",
    lines: [{
      id: "fault-1",
      locationId: "loc-1",
      systemId: "sys-1",
      routeSequence: 1,
      catalogItemId: "part-1",
      quantity: 1,
      inspectionEvidence: [{ id: "video-1", uploadStatus: "uploading" }],
    }],
  });
  expectFailure(missingEvidence, "MISSING_EVIDENCE");

  const started = unwrap(startGtServiceVerification(
    "gt_service",
    submittedRequest(),
    "2026-07-01T09:00:00Z",
  ));
  const deniedWithoutReason = verifyMunicipalFault({
    role: "gt_service",
    request: started,
    lineId: started.lines[0]!.id,
    decision: "denied",
    verifiedAt: "2026-07-01T09:05:00Z",
  });
  expectFailure(deniedWithoutReason, "INVALID_INPUT");
  const unfinished = finalizeGtServiceVerification(
    "gt_service",
    started,
    "2026-07-01T10:00:00Z",
  );
  expectFailure(unfinished, "INCOMPLETE_VERIFICATION");

  const allDenied = verifiedRequest(["denied", "denied", "denied"]);
  assert.equal(allDenied.status, "closed_no_work");
});

test("the route is part-centric across ordered system checkpoints and excludes denied faults", () => {
  const route = unwrap(createServiceRouteFromRequest({
    role: "gt_office",
    routeId: "route-denial",
    request: verifiedRequest(["confirmed", "confirmed", "denied"]),
  }));
  assert.deepEqual(route.targetCatalogItemIds, ["shock-absorber", "lid-lock"]);
  assert.equal(route.checkpoints.length, 1);
  assert.equal(route.checkpoints[0]!.tasks.length, 2);
  assert.deepEqual(materialRequirements(route), [
    { catalogItemId: "shock-absorber", quantity: 1 },
    { catalogItemId: "lid-lock", quantity: 2 },
  ]);
  assert.equal("assignedTeamId" in route, false, "the single Service team is implicit");
});

test("exact stock/invoice and purchase/confirmation/receipt gates protect scheduling", () => {
  const route = unwrap(createServiceRouteFromRequest({
    role: "gt_office",
    routeId: "route-materials",
    request: verifiedRequest(),
  }));
  const shortPlan = planRouteMaterials({
    role: "gt_office",
    route,
    planId: "bad-plan",
    createdAt: "2026-07-02T08:00:00Z",
    stockInvoiceNumber: "INV-1",
    allocations: [
      { catalogItemId: "shock-absorber", fromStockQuantity: 1, purchaseQuantity: 0 },
      { catalogItemId: "lid-lock", fromStockQuantity: 2, purchaseQuantity: 0 },
    ],
  });
  expectFailure(shortPlan, "INVALID_INPUT");

  const ready = materialReadyRoute();
  assert.equal(ready.status, "ready_to_schedule");
  assert.equal(ready.materialPlans[0]!.status, "materials_ready");
  const forbidden = scheduleServiceRoute({
    role: "gt_office",
    route: ready,
    scheduledAt: "2026-07-06T08:00:00Z",
    scheduledFor: "2026-07-07T07:00:00Z",
  });
  expectFailure(forbidden, "FORBIDDEN");
});

test("rain ends only the current run; completed checkpoints survive rescheduling", () => {
  let route = unwrap(scheduleServiceRoute({
    role: "gt_service",
    route: materialReadyRoute(),
    scheduledAt: "2026-07-06T08:00:00Z",
    scheduledFor: "2026-07-07T07:00:00Z",
  }));
  route = unwrap(startServiceRouteRun({
    role: "gt_service",
    route,
    runId: "run-day-1",
    startedAt: "2026-07-07T07:05:00Z",
  }));
  const firstId = route.checkpoints[0]!.id;
  route = unwrap(startRouteCheckpoint({
    role: "gt_service",
    route,
    checkpointId: firstId,
    startedAt: "2026-07-07T07:10:00Z",
  }));

  const missing = completeRouteRepairTask({
    role: "gt_service",
    route,
    checkpointId: firstId,
    taskId: route.checkpoints[0]!.tasks[0]!.id,
    completedAt: "2026-07-07T07:20:00Z",
  });
  expectFailure(missing, "MISSING_EVIDENCE");
  route = addReadyEvidence(route, firstId, "day1-system1", "2026-07-07T07:15:00Z");
  route = completeActiveCheckpoint(route, firstId, "2026-07-07T07:25:00Z");
  route = unwrap(endServiceRouteRunEarly({
    role: "gt_service",
    route,
    endedAt: "2026-07-07T07:30:00Z",
    reason: "rain",
    nextScheduledFor: "2026-07-08T07:00:00Z",
  }));
  assert.equal(route.status, "paused");
  assert.equal(route.checkpoints[0]!.status, "completed");
  assert.equal(route.runs[0]!.earlyEndReason, "rain");

  route = unwrap(scheduleServiceRoute({
    role: "gt_service",
    route,
    scheduledAt: "2026-07-07T12:00:00Z",
    scheduledFor: "2026-07-08T07:00:00Z",
  }));
  route = unwrap(startServiceRouteRun({
    role: "gt_service",
    route,
    runId: "run-day-2",
    startedAt: "2026-07-08T07:00:00Z",
  }));
  const secondId = route.checkpoints[1]!.id;
  route = unwrap(startRouteCheckpoint({
    role: "gt_service",
    route,
    checkpointId: secondId,
    startedAt: "2026-07-08T07:05:00Z",
  }));
  route = addReadyEvidence(route, secondId, "day2-system2", "2026-07-08T07:10:00Z");
  route = completeActiveCheckpoint(route, secondId, "2026-07-08T07:20:00Z");
  route = unwrap(submitServiceRouteForAcceptance({
    role: "gt_service",
    route,
    submittedAt: "2026-07-08T07:30:00Z",
  }));
  assert.equal(route.status, "awaiting_acceptance");
  assert.equal(route.runs.length, 2);

  for (const checkpoint of route.checkpoints) {
    route = unwrap(reviewRouteCheckpoint({
      role: "municipality_inspector",
      route,
      eventId: `accept-${checkpoint.id}`,
      checkpointId: checkpoint.id,
      decision: "accept",
      signatureName: "Tbilservice Inspector",
      decidedAt: "2026-07-08T09:00:00Z",
    }));
  }
  assert.equal(route.status, "accepted");
});

test("rework is reasoned and needs fresh evidence after the acceptance decision", () => {
  let route = unwrap(scheduleServiceRoute({
    role: "gt_service",
    route: materialReadyRoute(),
    scheduledAt: "2026-07-06T08:00:00Z",
    scheduledFor: "2026-07-07T07:00:00Z",
  }));
  route = unwrap(startServiceRouteRun({
    role: "gt_service",
    route,
    runId: "run-original",
    startedAt: "2026-07-07T07:00:00Z",
  }));
  for (const checkpoint of route.checkpoints) {
    route = unwrap(startRouteCheckpoint({
      role: "gt_service",
      route,
      checkpointId: checkpoint.id,
      startedAt: "2026-07-07T07:05:00Z",
    }));
    route = addReadyEvidence(route, checkpoint.id, `original-${checkpoint.id}`, "2026-07-07T07:10:00Z");
    route = completeActiveCheckpoint(route, checkpoint.id, "2026-07-07T07:20:00Z");
  }
  route = unwrap(submitServiceRouteForAcceptance({
    role: "gt_service",
    route,
    submittedAt: "2026-07-07T08:00:00Z",
  }));
  const checkpointId = route.checkpoints[0]!.id;
  const noReason = reviewRouteCheckpoint({
    role: "municipality_inspector",
    route,
    eventId: "rework-bad",
    checkpointId,
    decision: "rework",
    signatureName: "Inspector",
    decidedAt: "2026-07-07T09:00:00Z",
  });
  expectFailure(noReason, "INVALID_INPUT");
  route = unwrap(reviewRouteCheckpoint({
    role: "municipality_inspector",
    route,
    eventId: "rework-1",
    checkpointId,
    decision: "rework",
    signatureName: "Inspector",
    reason: "Post-repair video shows the damper still catching.",
    decidedAt: "2026-07-07T09:00:00Z",
  }));
  route = unwrap(scheduleServiceRoute({
    role: "gt_service",
    route,
    scheduledAt: "2026-07-07T10:00:00Z",
    scheduledFor: "2026-07-08T07:00:00Z",
  }));
  route = unwrap(startServiceRouteRun({
    role: "gt_service",
    route,
    runId: "run-rework",
    startedAt: "2026-07-08T07:00:00Z",
  }));
  route = unwrap(startRouteCheckpoint({
    role: "gt_service",
    route,
    checkpointId,
    startedAt: "2026-07-08T07:05:00Z",
  }));
  const oldEvidenceRejected = completeRouteRepairTask({
    role: "gt_service",
    route,
    checkpointId,
    taskId: route.checkpoints[0]!.tasks[0]!.id,
    completedAt: "2026-07-08T07:10:00Z",
  });
  expectFailure(oldEvidenceRejected, "MISSING_EVIDENCE");
  route = addReadyEvidence(route, checkpointId, "rework", "2026-07-08T07:10:00Z");
  route = completeActiveCheckpoint(route, checkpointId, "2026-07-08T07:20:00Z");
  assert.equal(route.checkpoints[0]!.status, "completed");
});
