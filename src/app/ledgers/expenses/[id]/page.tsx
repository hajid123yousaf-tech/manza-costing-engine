"use client";

import { useMemo } from "react";
import { useParams } from "next/navigation";
import { AddOrEdit } from "@/lib/auth";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import { monthLabel } from "@/lib/attendanceSalary";
import {
  buildLedger,
  expenseEntries,
  fmtAmt,
  inPeriod,
  ledgerTable,
  periodLabel,
  round2,
  type ReportTable,
} from "@/lib/ledgers";
import { ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";

/** One expense head's own ledger. Each row's pencil opens the voucher for editing. */
export default function ExpenseCategoryLedgerPage() {
  const params = useParams<{ id: string }>();
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = usePeriod("this_fy");
  const { mode: printing, print } = usePrintMode("report");

  const category = data?.categories.find((c) => c.id === params.id) ?? null;

  /** This category's posted expenses. `debit` is the PKR amount. */
  const entries = useMemo(
    () => (data && L && category ? expenseEntries(data.vouchers, L, category.id) : null),
    [data, L, category],
  );
  const view = useMemo(() => {
    if (!category || !entries) return null;
    const ledger = buildLedger(0, entries, period);

    let count = 0;
    let sum = 0;
    const byMonth = new Map<string, { count: number; amount: number }>();
    for (const e of entries) {
      if (!inPeriod(e.date, period)) continue;
      count += 1;
      sum += e.debit;
      const m = e.date.slice(0, 7);
      const cur = byMonth.get(m) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += e.debit;
      byMonth.set(m, cur);
    }
    const months = [...byMonth.keys()].sort();
    const total = round2(sum);
    const monthly: ReportTable = {
      title: "Monthly totals (PKR)",
      headers: ["Month", "Vouchers", "Amount (PKR)"],
      numeric: [false, true, true],
      widths: [18, 10, 18],
      rows: [
        ...months.map((m) => ({ cells: [monthLabel(`${m}-01`), String(byMonth.get(m)!.count), round2(byMonth.get(m)!.amount)] })),
        ...(months.length ? [{ cells: ["Total", String(count), total], kind: "total" as const }] : []),
      ],
    };
    return { ledger, table: ledgerTable(ledger, { title: `Expense ledger — ${category.name}` }), monthly, total, count };
  }, [category, entries, period]);

  const pLabel = periodLabel(period);

  return (
    <>
      <div className="print:hidden">
        {error ? <ErrorNote message={error} /> : null}
        {loading ? (
          <Spinner label="Loading expense ledger…" />
        ) : !category || !view ? (
          error ? null : (
            <Card className="p-6">
              <p className="mb-4 text-ink">Expense category not found.</p>
              <ButtonLink href="/ledgers/expenses">Back to expenses</ButtonLink>
            </Card>
          )
        ) : (
          <>
            <PageHeader title={category.name} description="Expense ledger · Amounts in PKR">
              {!category.is_active ? <Pill>Inactive</Pill> : null}
              <ButtonLink href="/ledgers/expenses" variant="ghost">
                All expenses
              </ButtonLink>
            </PageHeader>

            <div className="mb-6 grid grid-cols-1 gap-5 sm:grid-cols-3">
              <Stat label={`Spent (${pLabel})`} value={`PKR ${fmtAmt(view.total)}`} />
              <Stat label="Vouchers" value={String(view.count)} />
              <Stat label="Total to period end" value={`PKR ${fmtAmt(view.ledger.closing)}`} />
            </div>

            <Card className="mb-5 p-5">
              <PeriodFilter period={period} onChange={setPeriod} />
            </Card>

            <SectionHeading
              title="Expense ledger"
              description={`${pLabel} · Use the pencil on a row to edit that voucher.`}
              action={
                <ExportButtons
                  onPrint={() => print()}
                  onExcel={() =>
                    downloadReportExcel(`Expense ledger ${category.name} ${pLabel}`, [
                      { name: "Ledger", subtitles: [`Expense ledger — ${category.name}`, `${pLabel} · Amounts in PKR`], tables: [view.table] },
                      { name: "Monthly", subtitles: [`Monthly totals — ${category.name}`, pLabel], tables: [view.monthly] },
                    ])
                  }
                >
                  <AddOrEdit>
                    <ButtonLink href="/ledgers/vouchers">New expense voucher</ButtonLink>
                  </AddOrEdit>
                </ExportButtons>
              }
            />
            <ReportTableView table={{ ...view.table, title: undefined }} className="mb-8" />
            <ReportTableView table={view.monthly} emptyText="No expenses in this period." />
          </>
        )}
      </div>
      {printing && category && view ? (
        <PrintReport title={`Expense ledger — ${category.name}`} subtitles={[pLabel, "Amounts in PKR"]} tables={[view.table, view.monthly]} />
      ) : null}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-5">
      <p className="text-[0.8rem] font-medium text-ink-soft">{label}</p>
      <p className="mt-1 text-[1.3rem] font-bold tabular-nums text-ink">{value}</p>
    </Card>
  );
}
