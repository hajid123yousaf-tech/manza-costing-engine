"use client";

import { useMemo, useState } from "react";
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
  periodFor,
  periodLabel,
  round2,
  type Period,
  type ReportTable,
} from "@/lib/ledgers";
import { ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

/** One expense head's own ledger. Each row's pencil opens the voucher for editing. */
export default function ExpenseCategoryLedgerPage() {
  const params = useParams<{ id: string }>();
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = useState<Period>(periodFor("this_fy"));

  const category = data?.categories.find((c) => c.id === params.id) ?? null;

  const view = useMemo(() => {
    if (!data || !L || !category) return null;
    const ledger = buildLedger(0, expenseEntries(data.vouchers, L, category.id), period);

    const inRange = data.vouchers.filter(
      (v) => v.status === "posted" && v.voucher_type === "expense" && v.expense_category_id === category.id && inPeriod(v.voucher_date, period),
    );
    const byMonth = new Map<string, { count: number; amount: number }>();
    for (const v of inRange) {
      const m = v.voucher_date.slice(0, 7);
      const cur = byMonth.get(m) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += v.amount_pkr;
      byMonth.set(m, cur);
    }
    const months = [...byMonth.keys()].sort();
    const total = round2(inRange.reduce((s, v) => s + v.amount_pkr, 0));
    const monthly: ReportTable = {
      title: "Monthly totals (PKR)",
      headers: ["Month", "Vouchers", "Amount (PKR)"],
      numeric: [false, true, true],
      widths: [18, 10, 18],
      rows: [
        ...months.map((m) => ({ cells: [monthLabel(`${m}-01`), String(byMonth.get(m)!.count), round2(byMonth.get(m)!.amount)] })),
        ...(months.length ? [{ cells: ["Total", String(inRange.length), total], kind: "total" as const }] : []),
      ],
    };
    return { ledger, table: ledgerTable(ledger, { title: `Expense ledger — ${category.name}` }), monthly, total, count: inRange.length };
  }, [data, L, category, period]);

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
                  onPrint={() => window.print()}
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
      {category && view ? (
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
