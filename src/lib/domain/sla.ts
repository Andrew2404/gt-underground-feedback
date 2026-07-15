import type { SlaClock, SlaPolicy } from "./types";

const DAY_MS = 86_400_000;
const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const DEFAULT_SLA_POLICY: SlaPolicy = {
  defectActDays: 10,
  repairDays: 60,
  replacedPartWarrantyMonths: 12,
  inspectionCadenceMonths: 1,
};

function asDate(input: string | Date): Date {
  const parsed =
    input instanceof Date
      ? new Date(input.getTime())
      : new Date(DAY_ONLY.test(input) ? `${input}T00:00:00.000Z` : input);
  if (!Number.isFinite(parsed.getTime())) throw new RangeError(`Invalid date: ${String(input)}`);
  return parsed;
}

function startOfUtcDay(input: string | Date): Date {
  const date = asDate(input);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addCalendarDays(input: string | Date, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError("Calendar days must be an integer.");
  const date = startOfUtcDay(input);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDay(date);
}

export function addCalendarMonths(input: string | Date, months: number): string {
  if (!Number.isInteger(months)) throw new RangeError("Calendar months must be an integer.");
  const date = startOfUtcDay(input);
  const originalDay = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(originalDay, lastDay));
  return isoDay(target);
}

export function calendarDayDifference(from: string | Date, to: string | Date): number {
  return Math.round((startOfUtcDay(to).getTime() - startOfUtcDay(from).getTime()) / DAY_MS);
}

export function calculateSlaClock(input: {
  readonly startedAt: string | Date;
  readonly allowanceDays: number;
  readonly now: string | Date;
  readonly completedAt?: string | Date;
}): SlaClock {
  if (!Number.isInteger(input.allowanceDays) || input.allowanceDays < 0) {
    throw new RangeError("SLA allowance must be a non-negative integer.");
  }
  const startedOn = isoDay(startOfUtcDay(input.startedAt));
  const dueOn = addCalendarDays(startedOn, input.allowanceDays);
  const completedOn = input.completedAt
    ? isoDay(startOfUtcDay(input.completedAt))
    : undefined;
  if (completedOn && calendarDayDifference(startedOn, completedOn) < 0) {
    throw new RangeError("Completion cannot precede the SLA start date.");
  }
  const reference = completedOn ?? isoDay(startOfUtcDay(input.now));
  const remainingDays = calendarDayDifference(reference, dueOn);
  const state = completedOn
    ? remainingDays >= 0
      ? "completed_on_time"
      : "completed_late"
    : remainingDays > 0
      ? "on_track"
      : remainingDays === 0
        ? "due_today"
        : "overdue";
  return {
    startedOn,
    dueOn,
    ...(completedOn ? { completedOn } : {}),
    state,
    remainingDays,
    overdueDays: Math.max(0, -remainingDays),
  };
}

export function calculateRepairSla(input: {
  readonly requestedAt: string | Date;
  readonly now: string | Date;
  readonly defectActAt?: string | Date;
  readonly repairCompletedAt?: string | Date;
  readonly policy?: SlaPolicy;
}): { readonly defectAct: SlaClock; readonly repair: SlaClock } {
  const policy = input.policy ?? DEFAULT_SLA_POLICY;
  return {
    defectAct: calculateSlaClock({
      startedAt: input.requestedAt,
      allowanceDays: policy.defectActDays,
      now: input.now,
      completedAt: input.defectActAt,
    }),
    repair: calculateSlaClock({
      startedAt: input.requestedAt,
      allowanceDays: policy.repairDays,
      now: input.now,
      completedAt: input.repairCompletedAt,
    }),
  };
}

export function calculateWarrantyExpiry(
  repairedAt: string | Date,
  warrantyMonths = DEFAULT_SLA_POLICY.replacedPartWarrantyMonths,
): string {
  return addCalendarMonths(repairedAt, warrantyMonths);
}

export function calculateNextInspectionDue(
  lastInspectionAt: string | Date,
  cadenceMonths = DEFAULT_SLA_POLICY.inspectionCadenceMonths,
): string {
  return addCalendarMonths(lastInspectionAt, cadenceMonths);
}

export function isRequestWithinServiceWindow(input: {
  readonly requestedAt: string | Date;
  readonly lastRequestOn: string | Date;
  readonly serviceWindowEndsOn: string | Date;
}): boolean {
  const requested = startOfUtcDay(input.requestedAt).getTime();
  return (
    requested <= startOfUtcDay(input.lastRequestOn).getTime() &&
    requested <= startOfUtcDay(input.serviceWindowEndsOn).getTime()
  );
}

