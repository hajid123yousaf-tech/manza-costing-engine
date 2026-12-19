"use client";

import { useMemo, useState } from "react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  buildLedger,
  expenseEntries,
  inPeriod,
  ledgerTable,
  periodFor,
  periodLabel,
  round2,
  type Period,
  type ReportTable,
} from "@/lib/ledgers";
import { monthLabel } from "@/lib/attendanceSalary";
import { Card, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

export default function ExpensesPage() {
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = useState<Period>(periodFor("this_month"));
  const [categoryId, setCategoryId] = useState<string>("all");

  const view = useMemo(() => {
    if (!data || !L) return null;
    const ledger = buildLedger(0, expenseEntries(data.vouchers, L, categoryId), period);

    const inRange = data.vouchers.filter(
      (v) =>
        v.status === "posted" &&
        v.voucher_type === "expense" &&
        inPeriod(v.voucher_date, period) &&
        (categoryId === "all" || v.expense_category_id === categoryId),
    );
    const catName = (id: string | null) => (id ? (L.category.get(id)?.name ?? "Uncategorised") : "Uncategorised");

    // Totals per category, in the categories' own sort order.
    const byCat = new Map<string, { count: number; amount: number }>();
    for (const v of inRange) {
      const k = v.expense_category_id ?? "";
      const cur = byCat.get(k) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += v.amount_pkr;
      byCat.set(k, cur);
    }
    const order = data.categories.map((c) => c.id);
    const catKeys = [...byCat.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const grand = round2(inRange.reduce((s, v) => s + v.amount_pkr, 0));
    const categoryTable: ReportTable = {
      title: "Totals by category",
      headers: ["Category", "Vouchers", "Amount (PKR)", "Share"],
      numeric: [false, true, true, true],
      widths: [30, 10, 18, 10],
      rows: [
        ...catKeys.map((k) => {
          const c = byCat.get(k)!;
          return {
            cells: [catName(k || null), String(c.count), round2(c.amount), grand ? `${((c.amount / grand) * 100).toFixed(1)}%` : "—"],
          };
        }),
        { cells: ["Total", String(inRange.length), grand, grand ? "100.0%" : "—"], kind: "total" as const },
      ],
    };

    // Monthly summary: one row per month, one column per category used.
    const months = [...new Set(inRange.map((v) => v.voucher_date.slice(0, 7)))].sort();
    const cell = new Map<string, number>();
    for (const v of inRange) {
      const key = `${v.voucher_date.slice(0, 7)}|${v.expense_category_id ?? ""}`;
      cell.set(key, (cell.get(key) ?? 0) + v.amount_pkr);
    }
    const monthlyTable: ReportTable = {
      title: "Monthly summary (PKR)",
      headers: ["Month", ...catKeys.map((k) => catName(k || null)), "Total"],
      numeric: [false, ...catKeys.map(() => true), true],
      widths: [16, ...catKeys.map(() => 15), 16],
      rows: [
        ...months.map((m) => {
          const vals = catKeys.map((k) => round2(cell.get(`${m}|${k}`) ?? 0));
          return {
            cells: [monthLabel(`${m}-01`), ...vals.map((x) => x || null), round2(vals.reduce((s, x) => s + x, 0))],
          };
        }),
        ...(months.length
          ? [
              {
                cells: ["Total", ...catKeys.map((k) => round2(byCat.get(k)!.amount)), grand],
                kind: "total" as const,
              },
            ]
          : []),
      ],
    };

    return {
      ledgerTable: ledgerTable(ledger, { title: "Expense ledger (PKR)" }),
      categoryTable,
      monthlyTable,
      scope: categoryId === "all" ? "All categories" : catName(categoryId),
    };
  }, [data, L, period, categoryId]);

  const pLabel = periodLabel(period);

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Expenses" description="Expense vouchers by category. All amounts in PKR." />
        {error ? <ErrorNote message={error} /> : null}
        {loading || !data || !view ? (
          error ? null : <Spinner label="Loading expenses…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <div className="flex flex-col gap-4">
                <PeriodFilter period={period} onChange={setPeriod} />
                <select className="field max-w-[16rem]" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
                  <option value="all">All categories</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.is_active ? "" : " (inactive)"}
                    </option>
                  ))}
                </select>
              </div>
            </Card>

            <SectionHeading
              title="Expense ledger"
              description={`${pLabel} · ${view.scope}`}
              action={
                <ExportButtons
                  onPrint={() => window.print()}
                  onExcel={() =>
                    downloadReportExcel(`Expenses ${view.scope} ${pLabel}`, [
                      { name: "Ledger", subtitles: ["Expense ledger", `${pLabel} · ${view.scope}`], tables: [view.ledgerTable] },
                      { name: "By category", subtitles: ["Expense totals by category", pLabel], tables: [view.categoryTable] },
                      { name: "Monthly", subtitles: ["Monthly expense summary", pLabel], tables: [view.monthlyTable] },
                    ])
                  }
                />
              }
            />
            <ReportTableView table={{ ...view.ledgerTable, title: undefined }} className="mb-8" />

            <div className="grid grid-cols-1 gap-5">
              <ReportTableView table={view.categoryTable} emptyText="No expenses in this period." />
              <ReportTableView table={view.monthlyTable} emptyText="No expenses in this period." />
            </div>
          </>
        )}
      </div>
      {view ? (
        <PrintReport
          title={`Expense ledger — ${view.scope}`}
          subtitles={[pLabel, "Amounts in PKR"]}
          tables={[view.ledgerTable, view.categoryTable, view.monthlyTable]}
        />
      ) : null}
    </>
  );
}
