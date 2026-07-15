import { failure, success, type DomainResult } from "./result";
import type {
  BudgetLine,
  BudgetValidation,
  Contract,
  ContractUsage,
  MoneyTetri,
} from "./types";

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function dateValue(input: string): number | null {
  const parsed = new Date(DAY_ONLY.test(input) ? `${input}T00:00:00.000Z` : input);
  return Number.isFinite(parsed.getTime()) ? parsed.getTime() : null;
}

function isMoney(value: number): value is MoneyTetri {
  return Number.isSafeInteger(value) && value >= 0;
}

export function calculateLineValueTetri(
  quantity: number,
  unitPriceTetri: MoneyTetri,
): DomainResult<MoneyTetri> {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return failure("INVALID_INPUT", "Quantity must be a positive integer.", {
      field: "quantity",
    });
  }
  if (!isMoney(unitPriceTetri)) {
    return failure("INVALID_INPUT", "Unit price must be non-negative integer tetri.", {
      field: "unitPriceTetri",
    });
  }
  const value = quantity * unitPriceTetri;
  if (!Number.isSafeInteger(value)) {
    return failure("INVALID_INPUT", "Line value exceeds the safe money range.");
  }
  return success(value);
}

export function applyDiscountTetri(
  ceilingPriceTetri: MoneyTetri,
  discountPct: number,
): DomainResult<MoneyTetri> {
  if (!isMoney(ceilingPriceTetri)) {
    return failure("INVALID_INPUT", "Ceiling price must be non-negative integer tetri.");
  }
  if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) {
    return failure("INVALID_INPUT", "Discount must be between 0 and 100 percent.");
  }
  return success(Math.round(ceilingPriceTetri * (1 - discountPct / 100)));
}

export function contractCoversDistrict(contract: Contract, districtId: string): boolean {
  return contract.districtIds === "all" || contract.districtIds.includes(districtId);
}

export interface ContractBudgetContext extends ContractUsage {
  readonly asOf: string;
  readonly outOfCatalogCapPct: number;
}

export function validateContractBudget(
  contract: Contract,
  lines: readonly BudgetLine[],
  context: ContractBudgetContext,
): DomainResult<BudgetValidation> {
  if (contract.status !== "active") {
    return failure("CONTRACT_INACTIVE", `Contract ${contract.number} is not active.`);
  }
  if (!isMoney(contract.budgetTetri) || !isMoney(context.committedTetri)) {
    return failure("INVALID_INPUT", "Contract budget and committed amount must be integer tetri.");
  }
  const existingOutOfCatalog = context.outOfCatalogCommittedTetri ?? 0;
  if (!isMoney(existingOutOfCatalog)) {
    return failure("INVALID_INPUT", "Out-of-catalog committed amount must be integer tetri.");
  }
  if (
    !Number.isFinite(context.outOfCatalogCapPct) ||
    context.outOfCatalogCapPct < 0 ||
    context.outOfCatalogCapPct > 100
  ) {
    return failure("INVALID_INPUT", "Out-of-catalog cap must be between 0 and 100 percent.");
  }

  const asOf = dateValue(context.asOf);
  const lastRequest = dateValue(contract.lastRequestOn);
  const ends = dateValue(contract.endsOn);
  if (asOf === null || lastRequest === null || ends === null) {
    return failure("INVALID_INPUT", "Contract dates and asOf must be valid dates.");
  }
  if (asOf > lastRequest) {
    return failure(
      "CONTRACT_REQUEST_WINDOW_CLOSED",
      `Contract ${contract.number} no longer accepts repair requests.`,
      { details: { lastRequestOn: contract.lastRequestOn } },
    );
  }
  if (asOf > ends) {
    return failure("CONTRACT_EXPIRED", `Contract ${contract.number} has expired.`, {
      details: { endsOn: contract.endsOn },
    });
  }
  if (lines.length === 0) {
    return failure("INVALID_INPUT", "At least one budget line is required.");
  }

  let allocationTetri = 0;
  let outOfCatalogAllocationTetri = 0;
  for (const line of lines) {
    if (line.contractId !== contract.id) {
      return failure("INVALID_INPUT", `Line ${line.id} belongs to another contract.`);
    }
    if (!contractCoversDistrict(contract, line.districtId)) {
      return failure(
        "CONTRACT_REGION_MISMATCH",
        `Contract ${contract.number} does not cover district ${line.districtId}.`,
        { details: { lineId: line.id, districtId: line.districtId } },
      );
    }
    const lineValue = calculateLineValueTetri(line.quantity, line.unitPriceTetri);
    if (!lineValue.ok) return lineValue;
    allocationTetri += lineValue.value;
    if (line.isOutOfCatalog) outOfCatalogAllocationTetri += lineValue.value;
  }

  const committedAfterTetri = context.committedTetri + allocationTetri;
  const remainingAfterTetri = contract.budgetTetri - committedAfterTetri;
  if (remainingAfterTetri < 0) {
    return failure("BUDGET_EXCEEDED", `Contract ${contract.number} budget would be exceeded.`, {
      details: {
        budgetTetri: contract.budgetTetri,
        committedTetri: context.committedTetri,
        allocationTetri,
        shortfallTetri: Math.abs(remainingAfterTetri),
      },
    });
  }

  const outOfCatalogAfter = existingOutOfCatalog + outOfCatalogAllocationTetri;
  const outOfCatalogLimit = Math.floor(
    contract.budgetTetri * (context.outOfCatalogCapPct / 100),
  );
  if (outOfCatalogAfter > outOfCatalogLimit) {
    return failure(
      "OUT_OF_CATALOG_CAP_EXCEEDED",
      `Contract ${contract.number} out-of-catalog cap would be exceeded.`,
      {
        details: {
          capPct: context.outOfCatalogCapPct,
          capTetri: outOfCatalogLimit,
          outOfCatalogAfterTetri: outOfCatalogAfter,
        },
      },
    );
  }

  return success({
    contractId: contract.id,
    allocationTetri,
    outOfCatalogAllocationTetri,
    committedAfterTetri,
    remainingAfterTetri,
    outOfCatalogSharePct:
      contract.budgetTetri === 0 ? 0 : (outOfCatalogAfter / contract.budgetTetri) * 100,
  });
}

