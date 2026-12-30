"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { monthLabel, monthRange } from "./attendanceSalary";
import type { AdvanceTransaction, Employee, SalaryLine, SalaryPeriod } from "./types";
import { num, voucherEditHref, type LedgerEntry } from "./ledgers";

export interface EmployeeLedgerSource {
  employees: Employee[];
  periods: SalaryPeriod[];
  lines: SalaryLine[];
  advances: AdvanceTransaction[];
  payments: SalaryPaymentVoucher[];
}

/** Posted expense vouchers with an employee selected — salary paid out. */
export interface SalaryPaymentVoucher {
  id: string;
  voucher_no: string | null;
  voucher_date: string;
  employee_id: string;
  amount_pkr: number;
  reference_no: string | null;
  description: string | null;
  created_at: string;
}

export type EmployeeEntryKind = "salary" | "given" | "repaid" | "payment";
export type EmployeeEntry = LedgerEntry & { kind: EmployeeEntryKind; employeeId: string };

export function employeeLabel(e: Pick<Employee, "employee_code" | "name">): string {
  return `#${e.employee_code} ${e.name}`;
}

/**
 * Employee personal account, from the company's side:
 *  Cr  salary payable (final_salary of finalized periods, dated month end)
 *  Cr  advance repaid (advance_transactions 'repaid')
 *  Dr  advance given  (advance_transactions 'given')
 *  Dr  salary payment (posted expense vouchers with employee_id)
 * final_salary is already net of that month's advance deduction, and the
 * matching 'repaid' row restores it, so Cr total = salary earned and the
 * advance is cleared once — paying out final_salary then settles to zero.
 *
 * Every entry carries an editHref to where its source row is edited.
 */
export function employeeEntries(src: EmployeeLedgerSource): EmployeeEntry[] {
  const finalized = new Map(src.periods.filter((p) => p.status === "finalized").map((p) => [p.id, p]));
  const out: EmployeeEntry[] = [];
  for (const l of src.lines) {
    const p = finalized.get(l.period_id);
    if (!p) continue;
    const amt = num(l.final_salary);
    const ym = p.period_month.slice(0, 7);
    out.push({
      id: l.id,
      employeeId: l.employee_id,
      kind: "salary",
      date: monthRange(p.period_month).end,
      voucherNo: `SAL-${ym}`,
      particulars: `Salary payable — ${monthLabel(p.period_month)}`,
      reference: "Salary sheet",
      debit: amt < 0 ? -amt : 0,
      credit: amt > 0 ? amt : 0,
      sortKey: `1|${l.id}`,
      editHref: `/attendance-salary/salary?month=${ym}`,
    });
  }
  for (const a of src.advances) {
    const amt = num(a.amount);
    const given = a.type === "given";
    out.push({
      id: a.id,
      employeeId: a.employee_id,
      kind: given ? "given" : "repaid",
      date: a.date,
      voucherNo: given ? "ADV" : "ADV-R",
      particulars: (given ? "Advance given" : "Advance repaid") + (a.notes ? ` — ${a.notes}` : ""),
      reference: "",
      debit: given ? amt : 0,
      credit: given ? 0 : amt,
      sortKey: `0|${a.created_at}`,
      editHref: `/attendance-salary/advances?edit=${a.id}`,
    });
  }
  for (const v of src.payments) {
    out.push({
      id: v.id,
      employeeId: v.employee_id,
      kind: "payment",
      date: v.voucher_date,
      voucherNo: v.voucher_no ?? "—",
      particulars: "Salary payment" + (v.description ? ` — ${v.description}` : ""),
      reference: v.reference_no ?? "",
      debit: num(v.amount_pkr),
      credit: 0,
      sortKey: `2|${v.created_at}`,
      editHref: voucherEditHref(v.id),
    });
  }
  return out;
}

/** Pages past PostgREST's default 1000-row response cap. */
async function fetchAll<T>(
  table: string,
  columns = "*",
  filter: (q: ReturnType<ReturnType<typeof supabase.from>["select"]>) => typeof q = (q) => q,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(supabase.from(table).select(columns)).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function fetchEmployeeLedgerSource(): Promise<EmployeeLedgerSource> {
  const [e, p, lines, advances, payments] = await Promise.all([
    supabase.from("employees").select("*").order("employee_code", { ascending: true }),
    supabase.from("salary_periods").select("*"),
    fetchAll<SalaryLine>("salary_lines"),
    fetchAll<AdvanceTransaction>("advance_transactions"),
    fetchAll<SalaryPaymentVoucher>(
      "ledger_vouchers",
      "id, voucher_no, voucher_date, employee_id, amount_pkr, reference_no, description, created_at",
      (q) => q.eq("voucher_type", "expense").eq("status", "posted").not("employee_id", "is", null),
    ),
  ]);
  const err = e.error || p.error;
  if (err) throw new Error(err.message);
  return {
    employees: (e.data ?? []) as Employee[],
    periods: (p.data ?? []) as SalaryPeriod[],
    lines,
    advances,
    payments,
  };
}

export function useEmployeeLedgerSource() {
  const [src, setSrc] = useState<EmployeeLedgerSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setSrc(await fetchEmployeeLedgerSource());
      setError(null);
    } catch (x) {
      setError(x instanceof Error ? x.message : "Failed to load the employee ledger.");
    }
  }, []);
  useEffect(() => {
    void (async () => {
      await reload();
    })();
  }, [reload]);
  return { src, error, reload };
}
