"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import { monthLabel, monthRange } from "@/lib/attendanceSalary";
import type { AdvanceTransaction, Employee, SalaryLine, SalaryPeriod } from "@/lib/types";
import {
  buildLedger,
  fmtBal,
  inPeriod,
  ledgerTable,
  num,
  periodFor,
  periodLabel,
  round2,
  type LedgerEntry,
  type Period,
  type ReportTable,
} from "@/lib/ledgers";
import { Card, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

interface Source {
  employees: Employee[];
  periods: SalaryPeriod[];
  lines: SalaryLine[];
  advances: AdvanceTransaction[];
  payments: SalaryPaymentVoucher[];
}

/** Posted expense vouchers with an employee selected — salary paid out. */
interface SalaryPaymentVoucher {
  id: string;
  voucher_no: string | null;
  voucher_date: string;
  employee_id: string;
  amount_pkr: number;
  reference_no: string | null;
  created_at: string;
}

type Kind = "salary" | "given" | "repaid" | "payment";
type TaggedEntry = LedgerEntry & { kind: Kind; employeeId: string };

/**
 * Read only. Employee personal account, from the company's side:
 *  Cr  salary payable (final_salary of finalized periods, dated month end)
 *  Cr  advance repaid (advance_transactions 'repaid')
 *  Dr  advance given  (advance_transactions 'given')
 *  Dr  salary payment (posted expense vouchers with employee_id)
 * final_salary is already net of that month's advance deduction, and the
 * matching 'repaid' row restores it, so Cr total = salary earned and the
 * advance is cleared once — paying out final_salary then settles to zero.
 */
function entriesFor(src: Source): TaggedEntry[] {
  const finalized = new Map(src.periods.filter((p) => p.status === "finalized").map((p) => [p.id, p]));
  const out: TaggedEntry[] = [];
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
    });
  }
  for (const v of src.payments) {
    out.push({
      id: v.id,
      employeeId: v.employee_id,
      kind: "payment",
      date: v.voucher_date,
      voucherNo: v.voucher_no ?? "—",
      particulars: "Salary payment",
      reference: v.reference_no ?? "",
      debit: num(v.amount_pkr),
      credit: 0,
      sortKey: `2|${v.created_at}`,
    });
  }
  return out;
}

/** Pages past PostgREST's default 1000-row response cap. */
async function fetchAll<T>(
  table: string,
  columns = "*",
  filter: (q: ReturnType<ReturnType<typeof supabase.from>["select"]>) => typeof q = (q) => q,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(supabase.from(table).select(columns)).order("id").range(from, from + 999);
    if (error) return { data: out, error };
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return { data: out, error: null };
  }
}

export default function EmployeeLedgerPage() {
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>(periodFor("this_fy"));
  const [employeeId, setEmployeeId] = useState<string>("all");

  useEffect(() => {
    void (async () => {
      const [e, p, l, a, v] = await Promise.all([
        supabase.from("employees").select("*").order("employee_code", { ascending: true }),
        supabase.from("salary_periods").select("*"),
        fetchAll<SalaryLine>("salary_lines"),
        fetchAll<AdvanceTransaction>("advance_transactions"),
        fetchAll<SalaryPaymentVoucher>(
          "ledger_vouchers",
          "id, voucher_no, voucher_date, employee_id, amount_pkr, reference_no, created_at",
          (q) => q.eq("voucher_type", "expense").eq("status", "posted").not("employee_id", "is", null),
        ),
      ]);
      const err = e.error || p.error || l.error || a.error || v.error;
      if (err) {
        setError(err.message);
        return;
      }
      setSrc({
        employees: (e.data ?? []) as Employee[],
        periods: (p.data ?? []) as SalaryPeriod[],
        lines: l.data,
        advances: a.data,
        payments: v.data,
      });
    })();
  }, []);

  const view = useMemo(() => {
    if (!src) return null;
    const all = entriesFor(src);
    const byEmp = new Map<string, TaggedEntry[]>();
    for (const e of all) {
      const list = byEmp.get(e.employeeId) ?? [];
      list.push(e);
      byEmp.set(e.employeeId, list);
    }

    const totals = { opening: 0, salary: 0, given: 0, repaid: 0, paid: 0, closing: 0 };
    const summaryRows = src.employees
      .map((emp) => {
        const list = byEmp.get(emp.id) ?? [];
        const ledger = buildLedger(0, list, period);
        const sum = (k: Kind) =>
          round2(list.filter((x) => x.kind === k && inPeriod(x.date, period)).reduce((s, x) => s + x.credit + x.debit, 0));
        const salary = sum("salary");
        const given = sum("given");
        const repaid = sum("repaid");
        const paid = sum("payment");
        return { emp, salary, given, repaid, paid, ledger, hasAny: list.length > 0 };
      })
      .filter((r) => r.hasAny || r.emp.is_active);
    for (const r of summaryRows) {
      totals.opening += r.ledger.opening;
      totals.salary += r.salary;
      totals.given += r.given;
      totals.repaid += r.repaid;
      totals.paid += r.paid;
      totals.closing += r.ledger.closing;
    }

    const summary: ReportTable = {
      title: "Summary",
      headers: ["Employee", "Opening", "Salary payable", "Advances given", "Advances repaid", "Salary paid", "Balance"],
      numeric: [false, true, true, true, true, true, true],
      widths: [28, 16, 16, 16, 16, 16, 18],
      rows: [
        ...summaryRows.map((r) => ({
          cells: [
            `#${r.emp.employee_code} ${r.emp.name}`,
            fmtBal(r.ledger.opening),
            r.salary || null,
            r.given || null,
            r.repaid || null,
            r.paid || null,
            fmtBal(r.ledger.closing),
          ],
        })),
        {
          cells: ["Total", fmtBal(totals.opening), round2(totals.salary), round2(totals.given), round2(totals.repaid), round2(totals.paid), fmtBal(totals.closing)],
          kind: "total" as const,
        },
      ],
    };

    const selected = employeeId === "all" ? null : summaryRows.find((r) => r.emp.id === employeeId) ?? null;
    return {
      summary,
      employees: summaryRows.map((r) => r.emp),
      selected: selected
        ? {
            label: `#${selected.emp.employee_code} ${selected.emp.name}`,
            table: ledgerTable(selected.ledger, { title: `Ledger — #${selected.emp.employee_code} ${selected.emp.name}` }),
          }
        : null,
    };
  }, [src, period, employeeId]);

  const pLabel = periodLabel(period);
  const tables = view ? (view.selected ? [view.selected.table] : [view.summary]) : [];
  const scope = view?.selected?.label ?? "All employees";

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Employee ledger"
          description="Read only — salary payable from finalized salary periods and advances, taken from Attendance & Salary. Cr = payable to the employee, Dr = employee owes us."
        />
        {error ? <ErrorNote message={error} /> : null}
        {!view ? (
          error ? null : <Spinner label="Loading employee ledger…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <div className="flex flex-col gap-4">
                <select className="field max-w-[18rem]" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} aria-label="Employee">
                  <option value="all">All employees (summary)</option>
                  {view.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      #{e.employee_code} {e.name}
                      {e.is_active ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
                <PeriodFilter period={period} onChange={setPeriod} />
              </div>
            </Card>
            <SectionHeading
              title={view.selected ? view.selected.label : "All employees"}
              description={`${pLabel} · Amounts in PKR · Salary payments are picked up from expense vouchers that have an employee selected.`}
              action={
                <ExportButtons
                  onPrint={() => window.print()}
                  onExcel={() =>
                    downloadReportExcel(`Employee ledger ${scope} ${pLabel}`, [
                      { name: view.selected ? "Ledger" : "Summary", subtitles: [`Employee ledger — ${scope}`, `${pLabel} · Amounts in PKR`], tables },
                    ])
                  }
                />
              }
            />
            {view.selected ? (
              <ReportTableView table={{ ...view.selected.table, title: undefined }} />
            ) : (
              <ReportTableView table={{ ...view.summary, title: undefined }} emptyText="No employees." />
            )}
          </>
        )}
      </div>
      {view ? <PrintReport title={`Employee ledger — ${scope}`} subtitles={[pLabel, "Amounts in PKR"]} tables={tables} /> : null}
    </>
  );
}
