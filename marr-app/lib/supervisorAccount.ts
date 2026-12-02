// Shared by app/api/supervisors/route.ts and app/api/supervisors/[id]/route.ts — kept out of
// either route.ts file since Next.js route handlers may only export recognized HTTP methods and
// config constants.
import { query, type RowDataPacket } from "@/lib/db";
import type { ReportAccess, SupervisorAccount } from "@/lib/types";

export const NO_REPORT_ACCESS: ReportAccess = { group_id: null, group_id2: null, all: false };

function isGroupId(v: unknown): v is number | null {
  return v === null || (typeof v === "number" && Number.isInteger(v));
}

export function isReportAccess(v: unknown): v is ReportAccess {
  if (typeof v !== "object" || v === null) return false;
  const a = v as Partial<ReportAccess>;
  return typeof a.all === "boolean" && isGroupId(a.group_id) && isGroupId(a.group_id2);
}

/** `all: true` overrides both group ids (normalized to null); `group_id2` is only meaningful when
 *  `group_id` is also set, so it's normalized to null whenever `group_id` is null. */
export function normalizeReportAccess(a: ReportAccess): ReportAccess {
  if (a.all) return { group_id: null, group_id2: null, all: true };
  return { group_id: a.group_id, group_id2: a.group_id === null ? null : a.group_id2, all: false };
}

/** Every referenced group id (deduplicated) must name an existing employee_groups row. */
export async function groupIdsExist(groupIds: number[]): Promise<boolean> {
  if (groupIds.length === 0) return true;
  const unique = [...new Set(groupIds)];
  const rows = await query<RowDataPacket[]>(
    `SELECT id FROM employee_groups WHERE id IN (${unique.map(() => "?").join(", ")})`,
    unique
  );
  return rows.length === unique.length;
}

export const SUPERVISOR_COLUMNS =
  "id, username, password_hash IS NOT NULL AS has_password, locked_until > NOW() AS locked, " +
  "can_manage_employees, can_manage_time_adjustment_history, can_delete_employees, " +
  "timemint_group_id, timemint_group_id2, timemint_all, " +
  "ot_group_id, ot_group_id2, ot_all, " +
  "fixed_time_group_id, fixed_time_group_id2, fixed_time_all, " +
  "allowance_group_id, allowance_group_id2, allowance_all, " +
  "mileage_group_id, mileage_group_id2, mileage_all";

export function toSupervisorAccount(r: RowDataPacket): SupervisorAccount {
  return {
    id: r.id,
    username: r.username,
    has_password: Boolean(r.has_password),
    locked: Boolean(r.locked),
    can_manage_employees: Boolean(r.can_manage_employees),
    can_manage_time_adjustment_history: Boolean(r.can_manage_time_adjustment_history),
    can_delete_employees: Boolean(r.can_delete_employees),
    timemint: { group_id: r.timemint_group_id, group_id2: r.timemint_group_id2, all: Boolean(r.timemint_all) },
    ot: { group_id: r.ot_group_id, group_id2: r.ot_group_id2, all: Boolean(r.ot_all) },
    fixed_time: { group_id: r.fixed_time_group_id, group_id2: r.fixed_time_group_id2, all: Boolean(r.fixed_time_all) },
    allowance: { group_id: r.allowance_group_id, group_id2: r.allowance_group_id2, all: Boolean(r.allowance_all) },
    mileage: { group_id: r.mileage_group_id, group_id2: r.mileage_group_id2, all: Boolean(r.mileage_all) },
  };
}
