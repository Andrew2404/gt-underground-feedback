import assert from "node:assert/strict";
import test from "node:test";

import {
  canEditReport,
  canRolePerform,
  finalizeReportVerification,
  generateWorkOrder,
  isReportLocked,
  reviewRepair,
  setGtDecision,
  startRepair,
  startReportVerification,
  submitMunicipalFunding,
  submitRepair,
  submitReport,
  systemStatusForWorkOrder,
  validateRepairSubmission,
  validateReportSubmission,
  verifyReportItem,
  type Contract,
  type InspectionReport,
  type WorkOrder,
} from "../../src/lib/domain";

function draftReport(): InspectionReport {
  return {
    id: "R-1",
    status: "draft",
    createdBy: "service-1",
    createdAt: "2026-07-01T08:00:00Z",
    evidence: [
      {
        id: "inspection-video-1",
        locationId: "loc-1",
        url: "https://evidence.example/loc-1.mp4",
        capturedAt: "2026-07-01T08:05:00Z",
      },
      {
        id: "inspection-video-2",
        locationId: "loc-2",
        url: "https://evidence.example/loc-2.mp4",
        capturedAt: "2026-07-01T08:10:00Z",
      },
    ],
    items: [
      {
        id: "item-1",
        systemId: "sys-1",
        locationId: "loc-1",
        districtId: "vake",
        repairCatalogId: "repair-9",
        quantity: 2,
        unitPriceTetri: 1_500,
        verificationStatus: "pending",
        fundingStatus: "pending",
      },
      {
        id: "item-2",
        systemId: "sys-2",
        locationId: "loc-2",
        districtId: "vake",
        repairCatalogId: "repair-14",
        quantity: 1,
        unitPriceTetri: 2_000,
        verificationStatus: "pending",
        fundingStatus: "pending",
      },
    ],
  };
}

const contract: Contract = {
  id: "contract-1",
  number: "GT-2026-014",
  status: "active",
  districtIds: ["vake"],
  budgetTetri: 100_000,
  lastRequestOn: "2026-11-02",
  endsOn: "2026-12-31",
};

function expectFailure<T>(
  result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string },
  code: string,
): asserts result is { readonly ok: false; readonly code: string } {
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, code);
}

test("roles are restricted to their workflow responsibilities", () => {
  assert.equal(canRolePerform("gt_service", "report.submit"), true);
  assert.equal(canRolePerform("gt_service", "report.verify"), false);
  assert.equal(canRolePerform("gt_office", "work_order.generate"), true);
  assert.equal(canRolePerform("municipality_office", "funding.decide"), true);
  assert.equal(canRolePerform("municipality_inspector", "acceptance.rework"), true);
  assert.equal(canRolePerform("municipality_inspector", "contract.manage"), false);
});

test("report submission requires evidence for every affected location", () => {
  const report = draftReport();
  const invalid = validateReportSubmission("gt_service", {
    ...report,
    evidence: report.evidence.filter((entry) => entry.locationId !== "loc-2"),
  });
  expectFailure(invalid, "MISSING_EVIDENCE");

  const forbidden = submitReport("gt_office", report, "2026-07-01T09:00:00Z");
  expectFailure(forbidden, "FORBIDDEN");
});

test("a submitted report locks when GT starts verification", () => {
  const submitted = submitReport("gt_service", draftReport(), "2026-07-01T09:00:00Z");
  assert.equal(submitted.ok, true);
  if (!submitted.ok) return;
  assert.equal(canEditReport("gt_service", submitted.value), true);
  assert.equal(isReportLocked(submitted.value), false);

  const verifying = startReportVerification(
    "gt_office",
    submitted.value,
    "2026-07-01T10:00:00Z",
  );
  assert.equal(verifying.ok, true);
  if (!verifying.ok) return;
  assert.equal(verifying.value.status, "verifying");
  assert.equal(isReportLocked(verifying.value), true);
  assert.equal(canEditReport("gt_service", verifying.value), false);

  const secondLock = startReportVerification(
    "gt_office",
    verifying.value,
    "2026-07-01T10:01:00Z",
  );
  expectFailure(secondLock, "INVALID_STATE");
});

test("GT verifies every row before funding and rejected rows require a reason", () => {
  const submitted = submitReport("gt_service", draftReport(), "2026-07-01T09:00:00Z");
  assert.ok(submitted.ok);
  if (!submitted.ok) return;
  const started = startReportVerification(
    "gt_office",
    submitted.value,
    "2026-07-01T10:00:00Z",
  );
  assert.ok(started.ok);
  if (!started.ok) return;

  const oneVerified = verifyReportItem(
    "gt_office",
    started.value,
    "item-1",
    "verified",
  );
  assert.ok(oneVerified.ok);
  if (!oneVerified.ok) return;
  const premature = finalizeReportVerification(
    "gt_office",
    oneVerified.value,
    "2026-07-01T11:00:00Z",
  );
  expectFailure(premature, "INCOMPLETE_VERIFICATION");

  const noReason = verifyReportItem(
    "gt_office",
    oneVerified.value,
    "item-2",
    "rejected",
  );
  expectFailure(noReason, "INVALID_INPUT");

  const allReviewed = verifyReportItem(
    "gt_office",
    oneVerified.value,
    "item-2",
    "rejected",
    "Video does not show the reported defect.",
  );
  assert.ok(allReviewed.ok);
  if (!allReviewed.ok) return;
  const finalized = finalizeReportVerification(
    "gt_office",
    allReviewed.value,
    "2026-07-01T11:00:00Z",
  );
  assert.ok(finalized.ok);
  if (finalized.ok) assert.equal(finalized.value.status, "awaiting_funding");
});

function verifiedReport(): InspectionReport {
  const base = draftReport();
  return {
    ...base,
    status: "awaiting_funding",
    lockedAt: "2026-07-01T10:00:00Z",
    verifiedAt: "2026-07-01T11:00:00Z",
    items: base.items.map((item) => ({ ...item, verificationStatus: "verified" })),
  };
}

test("municipality funding is row-by-row and contract validated", () => {
  const incomplete = submitMunicipalFunding({
    role: "municipality_office",
    report: verifiedReport(),
    selections: [{ itemId: "item-1", selected: true, contractId: contract.id }],
    contracts: [contract],
    usageByContract: {},
    asOf: "2026-07-02",
    outOfCatalogCapPct: 10,
  });
  expectFailure(incomplete, "INCOMPLETE_FUNDING");

  const funded = submitMunicipalFunding({
    role: "municipality_office",
    report: verifiedReport(),
    selections: [
      { itemId: "item-1", selected: true, contractId: contract.id },
      { itemId: "item-2", selected: false },
    ],
    contracts: [contract],
    usageByContract: {},
    asOf: "2026-07-02",
    outOfCatalogCapPct: 10,
  });
  assert.ok(funded.ok);
  if (!funded.ok) return;
  assert.equal(funded.value.report.status, "funding_submitted");
  assert.equal(funded.value.report.items[0]?.fundingStatus, "funded");
  assert.equal(funded.value.report.items[1]?.fundingStatus, "declined");
  assert.equal(funded.value.budgetValidations[0]?.allocationTetri, 3_000);
});

function fundedReport(): InspectionReport {
  const base = verifiedReport();
  return {
    ...base,
    status: "funding_submitted",
    fundedAt: "2026-07-02",
    items: base.items.map((item, index) =>
      index === 0
        ? { ...item, fundingStatus: "funded", contractId: contract.id }
        : { ...item, fundingStatus: "declined" },
    ),
  };
}

test("only accepted funded rows generate a priced work order", () => {
  const holdWithoutReason = setGtDecision(
    "gt_office",
    fundedReport(),
    "item-1",
    "hold",
  );
  expectFailure(holdWithoutReason, "INVALID_INPUT");

  const accepted = setGtDecision(
    "gt_office",
    fundedReport(),
    "item-1",
    "accept",
  );
  assert.ok(accepted.ok);
  if (!accepted.ok) return;
  assert.equal(accepted.value.status, "decided");

  const generated = generateWorkOrder({
    role: "gt_office",
    report: accepted.value,
    workOrderId: "WO-1",
    createdAt: "2026-07-03T09:00:00Z",
  });
  assert.ok(generated.ok);
  if (!generated.ok) return;
  assert.equal(generated.value.workOrder.items.length, 1);
  assert.equal(generated.value.workOrder.totalValueTetri, 3_000);
  assert.equal(generated.value.report.status, "work_ordered");
  assert.equal(generated.value.report.items[0]?.workOrderId, "WO-1");
});

function openWorkOrder(): WorkOrder {
  return {
    id: "WO-1",
    reportId: "R-1",
    status: "open",
    createdAt: "2026-07-03T09:00:00Z",
    totalValueTetri: 3_000,
    evidence: [],
    issues: [],
    acceptanceHistory: [],
    items: [
      {
        id: "WO-1:item-1",
        reportItemId: "item-1",
        systemId: "sys-1",
        locationId: "loc-1",
        districtId: "vake",
        repairCatalogId: "repair-9",
        contractId: contract.id,
        quantity: 2,
        unitPriceTetri: 1_500,
        lineValueTetri: 3_000,
        status: "pending",
      },
    ],
  };
}

test("repair submission requires complete before/after evidence and resolved issues", () => {
  const started = startRepair("gt_service", openWorkOrder(), "2026-07-04T08:00:00Z");
  assert.ok(started.ok);
  if (!started.ok) return;

  const missing = validateRepairSubmission("gt_service", started.value);
  expectFailure(missing, "MISSING_EVIDENCE");

  const withEvidence: WorkOrder = {
    ...started.value,
    evidence: [
      {
        id: "pre-1",
        stage: "pre",
        itemIds: ["WO-1:item-1"],
        url: "https://evidence.example/pre.mp4",
        capturedAt: "2026-07-04T08:05:00Z",
      },
      {
        id: "post-1",
        stage: "post",
        itemIds: ["WO-1:item-1"],
        url: "https://evidence.example/post.mp4",
        capturedAt: "2026-07-04T10:00:00Z",
      },
    ],
    issues: [{ id: "issue-1", systemId: "sys-1", status: "pending" }],
  };
  const unresolved = submitRepair("gt_service", withEvidence, "2026-07-04T10:05:00Z");
  expectFailure(unresolved, "UNRESOLVED_ISSUES");

  const ready = { ...withEvidence, issues: [{ ...withEvidence.issues[0]!, status: "converted" as const }] };
  const submitted = submitRepair("gt_service", ready, "2026-07-04T10:05:00Z");
  assert.ok(submitted.ok);
  if (submitted.ok) assert.equal(submitted.value.status, "awaiting_acceptance");
});

test("rework requires fresh post-repair evidence before resubmission", () => {
  const started = startRepair("gt_service", openWorkOrder(), "2026-07-04T08:00:00Z");
  assert.ok(started.ok);
  if (!started.ok) return;
  const firstSubmission = submitRepair(
    "gt_service",
    {
      ...started.value,
      evidence: [
        {
          id: "pre-1",
          stage: "pre",
          itemIds: ["WO-1:item-1"],
          url: "https://evidence.example/pre.mp4",
          capturedAt: "2026-07-04T08:05:00Z",
        },
        {
          id: "post-1",
          stage: "post",
          itemIds: ["WO-1:item-1"],
          url: "https://evidence.example/post.mp4",
          capturedAt: "2026-07-04T10:00:00Z",
        },
      ],
    },
    "2026-07-04T10:05:00Z",
  );
  assert.ok(firstSubmission.ok);
  if (!firstSubmission.ok) return;

  const forbidden = reviewRepair(
    "municipality_office",
    firstSubmission.value,
    { decision: "accept", signature: "Inspector" },
    "2026-07-05T09:00:00Z",
  );
  expectFailure(forbidden, "FORBIDDEN");

  const rework = reviewRepair(
    "municipality_inspector",
    firstSubmission.value,
    { decision: "rework", reason: "The lid still does not close." },
    "2026-07-05T09:00:00Z",
  );
  assert.ok(rework.ok);
  if (!rework.ok) return;
  assert.equal(rework.value.status, "rework_required");

  const staleEvidence = submitRepair(
    "gt_service",
    rework.value,
    "2026-07-05T12:00:00Z",
  );
  expectFailure(staleEvidence, "MISSING_EVIDENCE");

  const resubmitted = submitRepair(
    "gt_service",
    {
      ...rework.value,
      evidence: [
        ...rework.value.evidence,
        {
          id: "post-2",
          stage: "post",
          itemIds: ["WO-1:item-1"],
          url: "https://evidence.example/post-after-rework.mp4",
          capturedAt: "2026-07-05T11:00:00Z",
        },
      ],
    },
    "2026-07-05T12:00:00Z",
  );
  assert.ok(resubmitted.ok);
  if (!resubmitted.ok) return;

  const accepted = reviewRepair(
    "municipality_inspector",
    resubmitted.value,
    { decision: "accept", signature: "Nino Inspector" },
    "2026-07-05T13:00:00Z",
  );
  assert.ok(accepted.ok);
  if (!accepted.ok) return;
  assert.equal(accepted.value.status, "accepted");
  assert.equal(systemStatusForWorkOrder(accepted.value.status), "operational");
  assert.deepEqual(
    accepted.value.acceptanceHistory.map((event) => event.decision),
    ["rework", "accept"],
  );
});
