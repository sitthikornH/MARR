import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { query, type RowDataPacket } from "@/lib/db";
import type { ApiError, GroupLastUpdated } from "@/lib/types";

/**
 * GET (admin, or a supervisor with the Time Adjustment History permission) — per employee_groups.id,
 * the most recent time any employee in that group had a row written by the Settings > Time
 * Adjustment & OT History bookmarklet (lib/fixHistoryBookmarklet.ts), across both
 * time_adjustment_request and overtime_added_at. A group with no such record is left out.
 */
export async function GET(request: NextRequest): Promise<NextResponse<GroupLastUpdated[] | ApiError>> {
  const gate = await requireAuth(request, { timeAdjustmentHistory: true });
  if ("response" in gate) return gate.response;

  try {
    const rows = await query<RowDataPacket[]>(
      `SELECT e.group_id AS group_id, MAX(t.updated) AS last_updated
       FROM employees e
       JOIN (
         SELECT employee_id, imported_at AS updated FROM time_adjustment_request
         UNION ALL
         SELECT employee_id, updated_at AS updated FROM overtime_added_at
       ) t ON t.employee_id = e.id
       GROUP BY e.group_id`
    );
    return NextResponse.json(rows as GroupLastUpdated[], { status: 200 });
  } catch (error) {
    console.error("GET /api/timemint/history-last-updated failed:", error);
    return NextResponse.json({ error: "Failed to fetch last-updated times" }, { status: 500 });
  }
}
