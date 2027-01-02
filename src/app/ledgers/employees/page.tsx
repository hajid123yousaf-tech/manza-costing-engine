"use client";

import { useMemo, useState } from "react";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import { employeeEntries, employeeLabel, useEmployeeLedgerSource, type EmployeeEntry, type EmployeeEntryKind } from "@/lib/employeeLedger";
import { buildLedger, fmtBal, inPeriod, periodLabel, round2, type ReportTable } from "@/lib/ledgers";
import { Card, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";

/** All employees at a glance; each name opens that employee's own ledger. */
export default function EmployeeLedgersPage() {
  const { src, error } = useEmployeeLedgerSource();
  const [period, setPeriod] = usePeriod("this_fy");
  const { mode: printing, print } = usePrintMode("report");
  const [showInactive, setShowInactive] = useState(false);

  const byEmp = useMemo(() => {
    const map = new Map<string, EmployeeEntry[]>();
    for (const e of src ? employeeEntries(src) : []) {
      const list = map.get(e.employeeId) ?? [];
      list.push(e);
      map.set(e.employeeId, list);
    }
    return map;
  }, [src]);
  const summary = useMemo<ReportTable | null>(() => {
    if (!src) return null;
    const totals = { opening: 0, salary: 0, given: 0, repaid: 0, paid: 0, closing: 0 };
    const rows = src.employees
      .map((emp) => {
        const list = byEmp.get(emp.id) ?? [];
        const ledger = buildLedger(0, list, period);
        const sum: Record<EmployeeEntryKind, number> = { salary: 0, given: 0, repaid: 0, payment: 0 };
        for (const x of list) if (inPeriod(x.date, period)) sum[x.kind] = sum[x.kind] + x.credit + x.debit;
        return { emp, ledger, salary: round2(sum.salary), given: round2(sum.given), repaid: round2(sum.repaid), paid: round2(sum.payment), hasAny: list.length > 0 };
      })
      .filter((r) => r.emp.is_active || (showInactive && r.hasAny) || Math.abs(r.ledger.closing) >= 0.005);
    for (const r of rows) {
      totals.opening += r.ledger.opening;
      totals.salary += r.salary;
      totals.given += r.given;
      totals.repaid += r.repaid;
      totals.paid += r.paid;
      totals.closing += r.ledger.closing;
    }
    return {
      title: "Summary",
      headers: ["Employee", "Opening", "Salary payable", "Advances given", "Advances repaid", "Salary paid", "Balance"],
      numeric: [false, true, true, true, true, true, true],
      widths: [28, 16, 16, 16, 16, 16, 18],
      rows: [
        ...rows.map((r) => ({
          href: `/ledgers/employees/${r.emp.id}`,
          cells: [
            employeeLabel(r.emp) + (r.emp.is_active ? "" : " (inactive)"),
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
  }, [src, byEmp, period, showInactive]);

  const pLabel = periodLabel(period);

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Employee ledgers"
          description="Each employee has a separate ledger. Click a name to open it. Cr = payable to the employee, Dr = employee owes us."
        />
        {error ? <ErrorNote message={error} /> : null}
        {!summary ? (
          error ? null : <Spinner label="Loading employee ledgers…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <div className="flex flex-col gap-4">
                <PeriodFilter period={period} onChange={setPeriod} />
                <label className="flex items-center gap-2 text-[0.88rem] text-ink-soft">
                  <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                  Show inactive employees with entries
                </label>
              </div>
            </Card>
            <SectionHeading
              title="All employees"
              description={`${pLabel} · Amounts in PKR · Salary payments come from expense vouchers that have an employee selected.`}
              action={
                <ExportButtons
                  onPrint={() => print()}
                  onExcel={() =>
                    downloadReportExcel(`Employee ledgers summary ${pLabel}`, [
                      { name: "Summary", subtitles: ["Employee ledgers — summary", `${pLabel} · Amounts in PKR`], tables: [summary] },
                    ])
                  }
                />
              }
            />
            <ReportTableView table={{ ...summary, title: undefined }} emptyText="No employees." />
          </>
        )}
      </div>
      {printing && summary ? <PrintReport title="Employee ledgers — summary" subtitles={[pLabel, "Amounts in PKR"]} tables={[summary]} /> : null}
    </>
  );
}
