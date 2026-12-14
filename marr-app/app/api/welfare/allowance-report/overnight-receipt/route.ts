import { NextRequest, NextResponse } from "next/server";
import { canAccessSupervisedEmployee, forbidden, requireAuth } from "@/lib/auth";
import { execute, query, type RowDataPacket } from "@/lib/db";
import { classifyDay, type DayRuleRow } from "@/lib/dayRules";
import type { ApiError, OvernightReceiptRequest } from "@/lib/types";

interface ReportRow extends RowDataPacket, DayRuleRow {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * PUT: confirms or clears an overnight-stay accommodation receipt for one is_central_staff employee
 * and date (issue #1). Presence of a row is the only thing that earns such an employee a site
 * allowance for that date — see welfare rule 1 and the Allowance Report's Total Day.
 */
export async function PUT(request: NextRequest): Promise<NextResponse<OvernightReceiptRequest | ApiError>> {
  const gate = await requireAuth(request);
  if ("response" in gate) return gate.response;
  let body: Partial<OvernightReceiptRequest>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { employee_id, date, receipt } = body;
  if (!Number.isInteger(employee_id) || typeof date !== "string" || !DATE_RE.test(date) || typeof receipt !== "boolean") {
    return NextResponse.json({ error: "employee_id, date (YYYY-MM-DD), and receipt (boolean) are required" }, { status: 400 });
  }
  const employeeId: number = employee_id as number;
  if (!(await canAccessSupervisedEmployee(gate.auth, employeeId, "allowance"))) return forbidden();

  try {
    const employees = await query<RowDataPacket[]>(
      "SELECT id, is_central_staff, home_location FROM employees WHERE id = ?",
      [employeeId]
    );
    if (employees.length === 0) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }
    const employee = employees[0];
    if (!employee.is_central_staff) {
      return NextResponse.json({ error: "This employee is not a พนักงานส่วนกลาง (is_central_staff)" }, { status: 400 });
    }

    if (receipt) {
      const dayRows = await query<ReportRow[]>(
        `SELECT date, start_work_at, get_off_work_at, time_in, time_out, notice, place, row_type, day_type, holiday_name
         FROM attendance_report WHERE employee_id = ? AND date = ? ORDER BY id ASC`,
        [employeeId, date]
      );
      const day = classifyDay(date, dayRows);
      const places = (day.site ?? "").split(", ").filter(Boolean);
      const matchesHome = employee.home_location !== null && places.includes(employee.home_location as string);
      if (day.kind === "leave" || matchesHome) {
        return NextResponse.json({ error: "Not an eligible overnight-exception day" }, { status: 400 });
      }
      await execute("INSERT IGNORE INTO overnight_receipt (employee_id, date) VALUES (?, ?)", [employeeId, date]);
    } else {
      await execute("DELETE FROM overnight_receipt WHERE employee_id = ? AND date = ?", [employeeId, date]);
    }

    return NextResponse.json({ employee_id: employeeId, date, receipt }, { status: 200 });
  } catch (error) {
    console.error("PUT /api/welfare/allowance-report/overnight-receipt failed:", error);
    return NextResponse.json({ error: "Failed to save overnight receipt" }, { status: 500 });
  }
}
