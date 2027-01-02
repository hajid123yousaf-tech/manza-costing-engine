"use client";

import { useEffect, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { fetchAllPages } from "@/lib/ledgersData";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import {
  ATTENDANCE_DAY_COLUMNS,
  EMPLOYEE_COLUMNS,
  SALARY_LINE_COLUMNS,
  computeMonthlyAttendanceStats,
  currentMonthInput,
  daysInMonth,
  fetchCompanyPolicy,
  monthInputToPeriod,
  monthLabel,
  monthRange,
  recalcSalaryLine,
  round2,
  type AttendanceDay,
  type EditableSalaryFields,
  type EmployeeRow,
  type MonthlyAttendanceStats,
} from "@/lib/attendanceSalary";
import { formatMoney, formatNumber } from "@/lib/format";
import type { AdvanceTransaction, SalaryLine, SalaryPeriod } from "@/lib/types";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Spinner } from "@/components/ui";

interface Slip {
  employee: EmployeeRow;
  line: SalaryLine & { gross_salary: number; net_salary: number; final_salary: number };
  stats: MonthlyAttendanceStats;
  balAdvance: number;
}

interface Loaded {
  period: Pick<SalaryPeriod, "id" | "status"> | null;
  slips: Slip[];
}

const pkr = (n: number) => formatMoney(n, "PKR");

/**
 * Printable salary slips — one A4 page per employee.
 * ?month=YYYY-MM (required), &employee=<id> for a single slip.
 *
 * Figures are the saved salary_lines, put through exactly what the Salary page
 * does before showing them (time_tracking_enabled off → short time 0, then
 * recalcSalaryLine), and Bal Advance uses the Salary page's formula.
 * Attendance counts use computeMonthlyAttendanceStats, the same basis salary
 * generation uses.
 */
export default function SalarySlipsPage() {
  const { can } = useAuth();
  const allowed = can("salary", "view");
  const [monthInput, setMonthInput] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
  useEffect(() => {
    void (async () => {
      const q = new URLSearchParams(window.location.search);
      const m = q.get("month");
      setMonthInput(m && /^\d{4}-\d{2}$/.test(m) ? m : currentMonthInput());
      setEmployeeId(q.get("employee"));
    })();
  }, []);

  useEffect(() => {
    if (!monthInput || !allowed) return;
    const periodDate = monthInputToPeriod(monthInput);
    void (async () => {
      const { start, end } = monthRange(periodDate);
      const [empRes, periodRes, lineRes, paged, policyRes] = await Promise.all([
        supabase.from("employees").select(EMPLOYEE_COLUMNS),
        supabase.from("salary_periods").select("id, status").eq("period_month", periodDate).maybeSingle(),
        // Found through their period, so nothing waits for the period's id.
        supabase
          .from("salary_lines")
          .select(`${SALARY_LINE_COLUMNS}, salary_periods!inner(period_month)`)
          .eq("salary_periods.period_month", periodDate),
        Promise.all([
          fetchAllPages<Pick<AdvanceTransaction, "employee_id" | "type" | "amount">>(
            "advance_transactions",
            "employee_id, type, amount",
            ["id"],
            (q) => q.lte("date", end),
          ),
          fetchAllPages<AttendanceDay>("attendance_records", ATTENDANCE_DAY_COLUMNS, ["date", "id"], (q) =>
            q.gte("date", start).lte("date", end),
          ),
        ]).catch((e: unknown) => (e instanceof Error && e.message) || "Failed to load."),
        fetchCompanyPolicy(),
      ]);
      const err = empRes.error || periodRes.error;
      if (err || typeof paged === "string") {
        setError(err ? err.message : String(paged));
        return;
      }
      const [txns, attendance] = paged;
      const period = (periodRes.data ?? null) as Loaded["period"];
      if (!period) {
        setData({ period: null, slips: [] });
        return;
      }
      if (lineRes.error) {
        setError(lineRes.error.message);
        return;
      }

      const employees = new Map(((empRes.data ?? []) as EmployeeRow[]).map((e) => [e.id, e]));
      const advances = new Map<string, { given: number; repaid: number }>();
      for (const t of txns) {
        const a = advances.get(t.employee_id) ?? { given: 0, repaid: 0 };
        if (t.type === "given") a.given += Number(t.amount);
        else a.repaid += Number(t.amount);
        advances.set(t.employee_id, a);
      }
      const records = new Map<string, AttendanceDay[]>();
      for (const r of attendance) {
        const list = records.get(r.employee_id) ?? [];
        list.push(r);
        records.set(r.employee_id, list);
      }
      const finalized = period.status === "finalized";

      const slips: Slip[] = [];
      for (const raw of (lineRes.data ?? []) as unknown as SalaryLine[]) {
        const employee = employees.get(raw.employee_id);
        if (!employee) continue;
        // Same as the Salary page's toDraft + rows mapping.
        const line = {
          ...raw,
          base_pay: Number(raw.base_pay),
          per_day_rate: Number(raw.per_day_rate),
          deduction_days: Number(raw.deduction_days),
          overtime_amount: Number(raw.overtime_amount),
          mess_allowance: Number(raw.mess_allowance),
          advance_repayment: Number(raw.advance_repayment),
          short_time_deduction: Number(raw.short_time_deduction),
        };
        const editable: EditableSalaryFields = employee.time_tracking_enabled ? line : { ...line, short_time_deduction: 0 };
        const derived = recalcSalaryLine(editable, employee.pay_type === "monthly");
        const adv = advances.get(employee.id) ?? { given: 0, repaid: 0 };
        slips.push({
          employee,
          line: { ...line, ...editable, ...derived },
          stats: computeMonthlyAttendanceStats(employee, policyRes.policy, periodDate, records.get(employee.id) ?? []),
          balAdvance: round2(adv.given - adv.repaid - (finalized ? 0 : editable.advance_repayment)),
        });
      }
      slips.sort((a, b) => a.employee.employee_code - b.employee.employee_code);
      setData({ period, slips });
    })();
  }, [monthInput, allowed]);

  const shown = useMemo(
    () => (data ? (employeeId ? data.slips.filter((s) => s.employee.id === employeeId) : data.slips) : []),
    [data, employeeId],
  );

  if (!allowed) return null;
  const periodDate = monthInput ? monthInputToPeriod(monthInput) : null;
  const backHref = `/attendance-salary/salary${monthInput ? `?month=${monthInput}` : ""}`;

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Salary slips"
          description={periodDate ? `${monthLabel(periodDate)} · ${employeeId ? "One employee" : "All employees"} · one A4 page per slip` : undefined}
        >
          <ButtonLink href={backHref} variant="ghost">
            Back to salary
          </ButtonLink>
          {employeeId ? (
            <Button onClick={() => setEmployeeId(null)}>Show all employees</Button>
          ) : null}
          <Button variant="primary" disabled={shown.length === 0} onClick={() => window.print()}>
            <Printer size={16} /> Print
          </Button>
        </PageHeader>
        {error ? <ErrorNote message={error} /> : null}
        {data?.period && data.period.status !== "finalized" ? (
          <p className="mb-4 text-[0.88rem] text-ink-soft">
            This month is still a draft. Slips show the saved figures and are marked DRAFT.
          </p>
        ) : null}
      </div>

      {!data ? (
        error ? null : <Spinner label="Loading salary slips…" />
      ) : shown.length === 0 ? (
        <Card className="p-8 text-center print:hidden">
          <p className="text-ink">
            {!data.period
              ? `No salary period for ${periodDate ? monthLabel(periodDate) : "this month"} yet.`
              : "No salary line for this employee in this month."}
          </p>
        </Card>
      ) : (
        <div className="flex flex-col items-center gap-6 print:block">
          {shown.map((s) => (
            <SalarySlip key={s.employee.id} slip={s} periodDate={periodDate!} draft={data.period?.status !== "finalized"} />
          ))}
        </div>
      )}
    </>
  );
}

function SalarySlip({ slip, periodDate, draft }: { slip: Slip; periodDate: string; draft: boolean }) {
  const { employee: e, line: l, stats } = slip;
  const isMonthly = e.pay_type === "monthly";
  // Monthly: gross = base − deduction days × per day, so this is exactly the amount the Salary page deducts.
  const deductionDaysAmount = isMonthly ? round2(l.base_pay - l.gross_salary) : 0;
  const totalEarnings = round2(l.base_pay + l.overtime_amount + l.mess_allowance);
  const totalDeductions = round2(deductionDaysAmount + l.advance_repayment + l.short_time_deduction);
  const otHours = stats.countedOvertimeMinutes / 60;
  const minutes = [
    { label: "Late", raw: stats.lateMinutes, counted: stats.countedLateMinutes },
    { label: "Left early", raw: stats.earlyLeaveMinutes, counted: stats.countedEarlyLeaveMinutes },
    { label: "Overtime", raw: stats.overtimeMinutes, counted: stats.countedOvertimeMinutes },
  ].filter((m) => m.raw > 0);

  return (
    <article className="salary-slip w-full max-w-[210mm] rounded-2xl border border-hairline bg-white p-8 text-[#000] shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <header className="mb-5 border-b-2 border-black pb-3 text-center">
        <p className="text-[1.25rem] font-bold tracking-wide">MANZA TEXTILE MILLS</p>
        <p className="text-[0.95rem] font-semibold">Salary Slip — {monthLabel(periodDate)}</p>
        {draft ? <p className="mt-1 text-[0.78rem] font-bold tracking-widest">DRAFT — NOT FINALIZED</p> : null}
      </header>

      <table className="slip-table mb-5">
        <tbody>
          <tr>
            <th>Employee</th>
            <td>{e.name}</td>
            <th>Code</th>
            <td>#{e.employee_code}</td>
          </tr>
          <tr>
            <th>Designation</th>
            <td>{e.designation || "—"}</td>
            <th>Pay type</th>
            <td>{isMonthly ? "Monthly salary" : "Daily wage"}</td>
          </tr>
        </tbody>
      </table>

      <p className="slip-section">Attendance</p>
      <table className="slip-table mb-5">
        <tbody>
          <tr>
            <th>Days in month</th>
            <td className="v">{daysInMonth(periodDate)}</td>
            <th>Days present</th>
            <td className="v">{stats.present}</td>
          </tr>
          <tr>
            <th>Absent</th>
            <td className="v">{stats.absent}</td>
            <th>Leaves</th>
            <td className="v">{stats.leave}</td>
          </tr>
          {stats.halfDay > 0 || otHours > 0 ? (
            <tr>
              <th>Half days</th>
              <td className="v">{stats.halfDay}</td>
              <th>{otHours > 0 ? "Overtime hours" : ""}</th>
              <td className="v">{otHours > 0 ? formatNumber(otHours, 1) : ""}</td>
            </tr>
          ) : null}
          {minutes.map((m) => (
            <tr key={m.label}>
              <th>{m.label} (minutes)</th>
              <td className="v">{m.raw}</td>
              <th>{m.label} counted</th>
              <td className="v">{m.counted}</td>
            </tr>
          ))}
          {isMonthly ? (
            <tr>
              <th>Leave days (salary sheet)</th>
              <td className="v">{l.leave_days}</td>
              <th>Deduction days</th>
              <td className="v">{formatNumber(l.deduction_days)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <div className="mb-5 grid grid-cols-2 gap-5">
        <div>
          <p className="slip-section">Earnings</p>
          <table className="slip-table">
            <tbody>
              <tr>
                <th>{isMonthly ? "Basic salary" : "Wages for days worked"}</th>
                <td className="v">{pkr(l.base_pay)}</td>
              </tr>
              {l.overtime_amount ? (
                <tr>
                  <th>Overtime</th>
                  <td className="v">{pkr(l.overtime_amount)}</td>
                </tr>
              ) : null}
              {l.mess_allowance ? (
                <tr>
                  <th>Mess allowance</th>
                  <td className="v">{pkr(l.mess_allowance)}</td>
                </tr>
              ) : null}
              <tr className="font-bold">
                <th>Total earnings</th>
                <td className="v">{pkr(totalEarnings)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div>
          <p className="slip-section">Deductions</p>
          <table className="slip-table">
            <tbody>
              {isMonthly ? (
                <tr>
                  <th>
                    Deduction days ({formatNumber(l.deduction_days)} × {pkr(l.per_day_rate)})
                  </th>
                  <td className="v">{pkr(deductionDaysAmount)}</td>
                </tr>
              ) : null}
              <tr>
                <th>Advance deduction</th>
                <td className="v">{pkr(l.advance_repayment)}</td>
              </tr>
              <tr>
                <th>Short time</th>
                <td className="v">{pkr(l.short_time_deduction)}</td>
              </tr>
              <tr className="font-bold">
                <th>Total deductions</th>
                <td className="v">{pkr(totalDeductions)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <table className="slip-table mb-3">
        <tbody>
          <tr className="text-[1.05rem] font-bold">
            <th>Net payable</th>
            <td className="v">{pkr(l.final_salary)}</td>
          </tr>
          <tr>
            <th>Advance balance after this month</th>
            <td className="v">{pkr(slip.balAdvance)}</td>
          </tr>
        </tbody>
      </table>
      {l.remarks ? <p className="mb-3 text-[0.85rem]">Remarks: {l.remarks}</p> : null}

      <div className="mt-20 grid grid-cols-2 gap-16 text-center text-[0.85rem]">
        <div>
          <div className="border-t border-black pt-1.5">Employee signature</div>
        </div>
        <div>
          <div className="border-t border-black pt-1.5">Owner signature</div>
        </div>
      </div>
    </article>
  );
}
