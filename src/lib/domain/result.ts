export type DomainFailureCode =
  | "FORBIDDEN"
  | "INVALID_STATE"
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "REPORT_LOCKED"
  | "INCOMPLETE_VERIFICATION"
  | "INCOMPLETE_FUNDING"
  | "INCOMPLETE_DECISIONS"
  | "MISSING_EVIDENCE"
  | "UNRESOLVED_ISSUES"
  | "CONTRACT_INACTIVE"
  | "CONTRACT_REGION_MISMATCH"
  | "CONTRACT_REQUEST_WINDOW_CLOSED"
  | "CONTRACT_EXPIRED"
  | "BUDGET_EXCEEDED"
  | "OUT_OF_CATALOG_CAP_EXCEEDED";

export interface DomainFailure {
  readonly ok: false;
  readonly code: DomainFailureCode;
  readonly message: string;
  readonly field?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface DomainSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

export type DomainResult<T> = DomainSuccess<T> | DomainFailure;

export function success<T>(value: T): DomainSuccess<T> {
  return { ok: true, value };
}

export function failure(
  code: DomainFailureCode,
  message: string,
  options: Pick<DomainFailure, "field" | "details"> = {},
): DomainFailure {
  return { ok: false, code, message, ...options };
}

