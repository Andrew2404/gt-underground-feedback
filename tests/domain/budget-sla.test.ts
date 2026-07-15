import assert from "node:assert/strict";
import test from "node:test";

import {
  addCalendarDays,
  addCalendarMonths,
  applyDiscountTetri,
  calculateNextInspectionDue,
  calculateRepairSla,
  calculateSlaClock,
  calculateWarrantyExpiry,
  isRequestWithinServiceWindow,
  validateContractBudget,
  type BudgetLine,
  type Contract,
} from "../../src/lib/domain";

const contract: Contract = {
  id: "c1",
  number: "GT-2026-014",
  status: "active",
  districtIds: ["vake"],
  budgetTetri: 100_000,
  lastRequestOn: "2026-11-02",
  endsOn: "2026-12-31",
};

function line(overrides: Partial<BudgetLine> = {}): BudgetLine {
  return {
    id: "line-1",
    districtId: "vake",
    contractId: contract.id,
    quantity: 2,
    unitPriceTetri: 10_000,
    ...overrides,
  };
}

test("discounted billing uses integer tetri", () => {
  const discounted = applyDiscountTetri(10_001, 10);
  assert.deepEqual(discounted, { ok: true, value: 9_001 });
  const invalid = applyDiscountTetri(10_000, 101);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, "INVALID_INPUT");
});

test("valid contract allocation returns committed and remaining amounts", () => {
  const result = validateContractBudget(contract, [line()], {
    asOf: "2026-07-15",
    committedTetri: 25_000,
    outOfCatalogCapPct: 10,
  });
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.value.allocationTetri, 20_000);
  assert.equal(result.value.committedAfterTetri, 45_000);
  assert.equal(result.value.remainingAfterTetri, 55_000);
});

test("contract budget enforces region, dates and available balance", () => {
  const region = validateContractBudget(contract, [line({ districtId: "isani" })], {
    asOf: "2026-07-15",
    committedTetri: 0,
    outOfCatalogCapPct: 10,
  });
  assert.equal(region.ok, false);
  if (!region.ok) assert.equal(region.code, "CONTRACT_REGION_MISMATCH");

  const late = validateContractBudget(contract, [line()], {
    asOf: "2026-11-03",
    committedTetri: 0,
    outOfCatalogCapPct: 10,
  });
  assert.equal(late.ok, false);
  if (!late.ok) assert.equal(late.code, "CONTRACT_REQUEST_WINDOW_CLOSED");

  const over = validateContractBudget(contract, [line()], {
    asOf: "2026-07-15",
    committedTetri: 90_000,
    outOfCatalogCapPct: 10,
  });
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.code, "BUDGET_EXCEEDED");
});

test("out-of-catalog work cannot exceed the configured contract cap", () => {
  const atCap = validateContractBudget(
    contract,
    [line({ quantity: 1, unitPriceTetri: 5_000, isOutOfCatalog: true })],
    {
      asOf: "2026-07-15",
      committedTetri: 20_000,
      outOfCatalogCommittedTetri: 5_000,
      outOfCatalogCapPct: 10,
    },
  );
  assert.ok(atCap.ok);

  const overCap = validateContractBudget(
    contract,
    [line({ quantity: 1, unitPriceTetri: 5_001, isOutOfCatalog: true })],
    {
      asOf: "2026-07-15",
      committedTetri: 20_000,
      outOfCatalogCommittedTetri: 5_000,
      outOfCatalogCapPct: 10,
    },
  );
  assert.equal(overCap.ok, false);
  if (!overCap.ok) assert.equal(overCap.code, "OUT_OF_CATALOG_CAP_EXCEEDED");
});

test("calendar helpers are timezone-stable and clamp month ends", () => {
  assert.equal(addCalendarDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addCalendarMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(calculateWarrantyExpiry("2024-02-29"), "2025-02-28");
  assert.equal(calculateNextInspectionDue("2026-01-31"), "2026-02-28");
});

test("SLA clocks expose due-today, overdue and completion states", () => {
  const dueToday = calculateSlaClock({
    startedAt: "2026-07-01",
    allowanceDays: 10,
    now: "2026-07-11",
  });
  assert.equal(dueToday.dueOn, "2026-07-11");
  assert.equal(dueToday.state, "due_today");
  assert.equal(dueToday.remainingDays, 0);

  const overdue = calculateSlaClock({
    startedAt: "2026-07-01",
    allowanceDays: 10,
    now: "2026-07-14",
  });
  assert.equal(overdue.state, "overdue");
  assert.equal(overdue.overdueDays, 3);

  const completedLate = calculateSlaClock({
    startedAt: "2026-07-01",
    allowanceDays: 10,
    now: "2026-08-01",
    completedAt: "2026-07-12",
  });
  assert.equal(completedLate.state, "completed_late");
  assert.equal(completedLate.overdueDays, 1);
});

test("repair SLA applies the 10-day act and 60-day repair rules", () => {
  const sla = calculateRepairSla({
    requestedAt: "2026-07-01",
    now: "2026-07-20",
    defectActAt: "2026-07-08",
  });
  assert.equal(sla.defectAct.state, "completed_on_time");
  assert.equal(sla.defectAct.dueOn, "2026-07-11");
  assert.equal(sla.repair.state, "on_track");
  assert.equal(sla.repair.dueOn, "2026-08-30");
  assert.equal(sla.repair.remainingDays, 41);
});

test("request window accepts boundary dates and rejects later requests", () => {
  assert.equal(
    isRequestWithinServiceWindow({
      requestedAt: "2026-11-02",
      lastRequestOn: "2026-11-02",
      serviceWindowEndsOn: "2026-12-31",
    }),
    true,
  );
  assert.equal(
    isRequestWithinServiceWindow({
      requestedAt: "2026-11-03",
      lastRequestOn: "2026-11-02",
      serviceWindowEndsOn: "2026-12-31",
    }),
    false,
  );
});
