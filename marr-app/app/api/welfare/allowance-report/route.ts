import { NextRequest, NextResponse } from "next/server";
import { canAccessSupervisedEmployee, forbidden, requireAuth } from "@/lib/auth";
import { query, type RowDataPacket } from "@/lib/db";
import { classifyMonth, dayBeforeMonth, type DayRuleRow } from "@/lib/dayRules";
import { timeAdjustmentStatusKind } from "@/lib/timeAdjustmentStatus";
import type { AllowanceReport, ApiError } from "@/lib/types";

interface ReportRow extends RowDataPacket, DayRuleRow {
  employee_name: string;
  position: string | null;
  department: string | null;
  approver_code: string | null;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

/**
 * GET ?employee_id=&month=&year= — the month's "Other Income for Allowance" data built from the
 * stored attendance_report rows (imported from TimeMint on /attendance/import).
 */
export async function GET(request: NextRequest): Promise<NextResponse<AllowanceReport | ApiError>> {
  const gate = await requireAuth(request);
  if ("response" in gate) return gate.response;
  const params = request.nextUrl.searchParams;
  const employeeIdNum = Number(params.get("employee_id"));
  const monthNum = Number(params.get("month"));
  const yearNum = Number(params.get("year"));

  if (!Number.isInteger(employeeIdNum) || !Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12 || !Number.isInteger(yearNum)) {
    return NextResponse.json({ error: "employee_id, month (1-12), and year are required" }, { status: 400 });
  }
  const employeeId: number = employeeIdNum;
  const month: number = monthNum;
  const year: number = yearNum;
  if (!(await canAccessSupervisedEmployee(gate.auth, employeeId, "allowance"))) return forbidden();

  try {
    const employees = await query<RowDataPacket[]>(
      "SELECT id, emp_code, name, base_allowance, base_allowance_holiday, return_home_rate, is_central_staff, home_location FROM employees WHERE id = ?",
      [employeeId]
    );
    if (employees.length === 0) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }
    const employee = employees[0];
    const isCentralStaff = Boolean(employee.is_central_staff);
    const homeLocation: string | null = employee.home_location;

    const rows = await query<ReportRow[]>(
      `SELECT date, employee_name, position, department, approver_code, start_work_at, get_off_work_at,
              time_in, time_out, notice, place, row_type, day_type, holiday_name
       FROM attendance_report
       WHERE employee_id = ? AND YEAR(date) = ? AND MONTH(date) = ?
       ORDER BY date ASC, id ASC`,
      [employeeId, year, month]
    );

    // Previous month's last day's last check-out, for the ประกาศ 002/2567 cross-month exception.
    const prevDayRows = await query<RowDataPacket[]>(
      `SELECT time_out FROM attendance_report
       WHERE employee_id = ? AND date = ? AND row_type = 'checklog' AND time_out IS NOT NULL
       ORDER BY time_out DESC LIMIT 1`,
      [employeeId, dayBeforeMonth(year, month)]
    );
    const prevMonthLastCheckOut: string | null = prevDayRows[0]?.time_out ?? null;

    let days = classifyMonth(year, month, rows, prevMonthLastCheckOut);

    // "พนักงานส่วนกลาง" (issue #1): no daily site allowance from the normal check-in rule — only a
    // day with a confirmed overnight_receipt counts as "work" for Total Day / rule 1. Does not touch
    // work_day (return-home bonus, rule 4), which keeps following the normal check-in rule.
    if (isCentralStaff) {
      const receipts = await query<RowDataPacket[]>(
        "SELECT date FROM overnight_receipt WHERE employee_id = ? AND YEAR(date) = ? AND MONTH(date) = ?",
        [employeeId, year, month]
      );
      const receiptDates = new Set(receipts.map((r) => r.date as string));
      days = days.map((d) => {
        const places = (d.site ?? "").split(", ").filter(Boolean);
        const matchesHome = homeLocation !== null && places.includes(homeLocation);
        const eligible = d.kind !== "leave" && !matchesHome;
        const receipt = receiptDates.has(d.date);
        if (receipt) {
          return { ...d, kind: "work", overnight_eligible: eligible, overnight_receipt: true, note: [d.note, "มีใบเสร็จค่าที่พักค้างคืน"].filter(Boolean).join("; ") };
        }
        if (d.kind === "work") {
          return { ...d, kind: "uncounted", overnight_eligible: eligible, overnight_receipt: false };
        }
        return { ...d, overnight_eligible: eligible, overnight_receipt: false };
      });
    }

    const fixRequests = await query<RowDataPacket[]>(
      "SELECT date, status FROM time_adjustment_request WHERE employee_id = ? AND YEAR(date) = ? AND MONTH(date) = ?",
      [employeeId, year, month]
    );
    const fixedTimeCounts: Record<string, number> = {};
    for (const r of fixRequests) {
      if (timeAdjustmentStatusKind(r.status) !== "approved") continue;
      fixedTimeCounts[r.date] = (fixedTimeCounts[r.date] ?? 0) + 1;
    }

    // Most frequent place among worked days is the form's "Site".
    const placeCounts = new Map<string, number>();
    for (const row of rows) {
      if (row.row_type === "checklog" && row.place) placeCounts.set(row.place, (placeCounts.get(row.place) ?? 0) + 1);
    }
    const site = [...placeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    const latest = rows[rows.length - 1];
    let directSuperior: string | null = latest?.approver_code ?? null;
    if (directSuperior) {
      const superiors = await query<RowDataPacket[]>("SELECT name FROM employees WHERE emp_code = ?", [directSuperior]);
      if (superiors.length > 0) directSuperior = `${superiors[0].name} (${directSuperior})`;
    }

    // The latest imported day's actual TimeMint shift/profile-derived start/end — no MARR override.
    const shiftDay = [...rows].reverse().find((r) => r.start_work_at && r.get_off_work_at);
    const workShift = shiftDay ? `${hhmm(shiftDay.start_work_at)}-${hhmm(shiftDay.get_off_work_at)}` : null;

    const report: AllowanceReport = {
      employee_id: employeeId,
      emp_code: employee.emp_code,
      employee_name: latest?.employee_name ?? employee.name,
      position: latest?.position ?? null,
      department: latest?.department ?? null,
      direct_superior: directSuperior,
      site,
      month,
      year,
      base_allowance: Number(employee.base_allowance),
      base_allowance_holiday: Number(employee.base_allowance_holiday),
      work_shift: workShift,
      is_central_staff: isCentralStaff,
      has_return_home: Number(employee.return_home_rate) > 0,
      days,
      fixed_time_counts: fixedTimeCounts,
      imported_days: new Set(rows.map((r) => r.date)).size,
    };
    return NextResponse.json(report, { status: 200 });
  } catch (error) {
    console.error("GET /api/welfare/allowance-report failed:", error);
    return NextResponse.json({ error: "Failed to build allowance report" }, { status: 500 });
  }
}
