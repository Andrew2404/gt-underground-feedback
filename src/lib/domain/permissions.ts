import { failure, success, type DomainResult } from "./result";
import type { DomainAction, Role } from "./types";

const ROLE_ACTIONS: Readonly<Record<Role, ReadonlySet<DomainAction>>> = {
  gt_office: new Set([
    "report.verify",
    "report.lock",
    "gt_decision.set",
    "work_order.generate",
    "contract.manage",
  ]),
  gt_service: new Set([
    "report.create",
    "report.edit",
    "report.submit",
    "repair.start",
    "repair.submit",
    "repair.issue_report",
  ]),
  municipality_office: new Set(["funding.decide"]),
  municipality_inspector: new Set(["acceptance.accept", "acceptance.rework"]),
};

export function canRolePerform(role: Role, action: DomainAction): boolean {
  return ROLE_ACTIONS[role].has(action);
}

export function guardRole(role: Role, action: DomainAction): DomainResult<true> {
  if (!canRolePerform(role, action)) {
    return failure("FORBIDDEN", `${role} cannot perform ${action}.`, {
      details: { role, action },
    });
  }
  return success(true);
}

