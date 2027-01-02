"use client";

import { useMemo } from "react";
import { useParams } from "next/navigation";
import { AddOrEdit, useAuth } from "@/lib/auth";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import { employeeEntries, employeeLabel, useEmployeeLedgerSource } from "@/lib/employeeLedger";
import { buildLedger, fmtAmt, fmtBal, inPeriod, ledgerTable, periodLabel, round2 } from "@/lib/ledgers";
import { ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";

/** One employee's own ledger. Every row has a pencil that opens its source entry for editing. */
export default function EmployeeLedgerPage() {
  const { can } = useAuth();
  const params = useParams<{ id: string }>();
  const { src, error } = useEmployeeLedgerSource();
  const [period, setPeriod] = usePeriod("this_fy");
  const { mode: printing, print } = usePrintMode("report");

  const emp = src?.employees.find((e) => e.id === params.id) ?? null;

  const list = useMemo(
    () => (src && emp ? employeeEntries(src).filter((e) => e.employeeId === emp.id) : null),
    [src, emp],
  );
  const view = useMemo(() => {
    if (!emp || !list) return null;
    const ledger = buildLedger(0, list, period);
    let salary = 0;
    let paid = 0;
    for (const x of list) {
      if (!inPeriod(x.date, period)) continue;
      if (x.kind === "salary") salary = salary + x.debit + x.credit;
      else if (x.kind === "payment") paid = paid + x.debit + x.credit;
    }
    return {
      ledger,
      table: ledgerTable(ledger, { title: `Ledger — ${employeeLabel(emp)}` }),
      salary: round2(salary),
      paid: round2(paid),
    };
  }, [emp, list, period]);

  const pLabel = periodLabel(period);
  const label = emp ? employeeLabel(emp) : "";

  return (
    <>
      <div className="print:hidden">
        {error ? <ErrorNote message={error} /> : null}
        {!src ? (
          error ? null : <Spinner label="Loading employee ledger…" />
        ) : !emp || !view ? (
          <Card className="p-6">
            <p className="mb-4 text-ink">Employee not found.</p>
            <ButtonLink href="/ledgers/employees">Back to employees</ButtonLink>
          </Card>
        ) : (
          <>
            <PageHeader title={label} description={[emp.designation, emp.pay_type === "monthly" ? "Monthly salary" : "Daily wage"].filter(Boolean).join(" · ")}>
              {!emp.is_active ? <Pill>Inactive</Pill> : null}
              <ButtonLink href="/ledgers/employees" variant="ghost">
                All employees
              </ButtonLink>
            </PageHeader>

            <div className="mb-6 grid grid-cols-1 gap-5 sm:grid-cols-4">
              <Stat label={`Opening (${pLabel})`} value={fmtBal(view.ledger.opening)} />
              <Stat label="Salary payable" value={fmtAmt(view.salary)} />
              <Stat label="Salary paid" value={fmtAmt(view.paid)} />
              <Stat label="Closing balance" value={fmtBal(view.ledger.closing)} hint="Cr = payable to the employee · Dr = employee owes us" />
            </div>

            <Card className="mb-5 p-5">
              <PeriodFilter period={period} onChange={setPeriod} />
            </Card>

            <SectionHeading
              title="Employee ledger"
              description={`${pLabel} · Amounts in PKR · Use the pencil on a row to edit that entry (salary sheet, advance or payment voucher).`}
              action={
                <ExportButtons
                  onPrint={() => print()}
                  onExcel={() =>
                    downloadReportExcel(`Employee ledger ${label} ${pLabel}`, [
                      { name: "Ledger", subtitles: [`Employee ledger — ${label}`, `${pLabel} · Amounts in PKR`], tables: [view.table] },
                    ])
                  }
                >
                  {can("salary", "view") ? <ButtonLink href="/attendance-salary/advances">Advances</ButtonLink> : null}
                  <AddOrEdit>
                    <ButtonLink href="/ledgers/vouchers">New payment voucher</ButtonLink>
                  </AddOrEdit>
                </ExportButtons>
              }
            />
            <ReportTableView table={{ ...view.table, title: undefined }} />
          </>
        )}
      </div>
      {printing && emp && view ? <PrintReport title={`Employee ledger — ${label}`} subtitles={[pLabel, "Amounts in PKR"]} tables={[view.table]} /> : null}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-5">
      <p className="text-[0.8rem] font-medium text-ink-soft">{label}</p>
      <p className="mt-1 text-[1.3rem] font-bold tabular-nums text-ink">PKR {value}</p>
      {hint ? <p className="text-[0.78rem] text-ink-soft">{hint}</p> : null}
    </Card>
  );
}
