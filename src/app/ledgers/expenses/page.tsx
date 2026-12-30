"use client";

import { useMemo, useState } from "react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  inPeriod,
  periodFor,
  periodLabel,
  round2,
  type Period,
  type ReportTable,
} from "@/lib/ledgers";
import { monthLabel } from "@/lib/attendanceSalary";
import { ButtonLink, Card, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

export default function ExpensesPage() {
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = useState<Period>(periodFor("this_month"));

  const view = useMemo(() => {
    if (!data || !L) return null;
    const inRange = data.vouchers.filter(
      (v) =>
        v.status === "posted" &&
        v.voucher_type === "expense" &&
        inPeriod(v.voucher_date, period),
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
    // Every active category gets a row (and its own ledger link), even with nothing this period.
    for (const c of data.categories) if (c.is_active && !byCat.has(c.id)) byCat.set(c.id, { count: 0, amount: 0 });
    const catKeys = [...byCat.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const usedKeys = catKeys.filter((k) => byCat.get(k)!.count > 0);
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
            href: k ? `/ledgers/expenses/${k}` : undefined,
            cells: [catName(k || null), String(c.count), round2(c.amount) || null, grand && c.amount ? `${((c.amount / grand) * 100).toFixed(1)}%` : "—"],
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
      headers: ["Month", ...usedKeys.map((k) => catName(k || null)), "Total"],
      numeric: [false, ...usedKeys.map(() => true), true],
      widths: [16, ...usedKeys.map(() => 15), 16],
      rows: [
        ...months.map((m) => {
          const vals = usedKeys.map((k) => round2(cell.get(`${m}|${k}`) ?? 0));
          return {
            cells: [monthLabel(`${m}-01`), ...vals.map((x) => x || null), round2(vals.reduce((s, x) => s + x, 0))],
          };
        }),
        ...(months.length
          ? [
              {
                cells: ["Total", ...usedKeys.map((k) => round2(byCat.get(k)!.amount)), grand],
                kind: "total" as const,
              },
            ]
          : []),
      ],
    };

    return { categoryTable, monthlyTable };
  }, [data, L, period]);

  const pLabel = periodLabel(period);

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Expense ledgers"
          description="Each expense head has a separate ledger. Click a category to open it. All amounts in PKR."
        >
          <ButtonLink href="/ledgers/settings" variant="ghost">
            Manage categories
          </ButtonLink>
        </PageHeader>
        {error ? <ErrorNote message={error} /> : null}
        {loading || !data || !view ? (
          error ? null : <Spinner label="Loading expenses…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <PeriodFilter period={period} onChange={setPeriod} />
            </Card>

            <SectionHeading
              title="Expense heads"
              description={pLabel}
              action={
                <ExportButtons
                  onPrint={() => window.print()}
                  onExcel={() =>
                    downloadReportExcel(`Expenses ${pLabel}`, [
                      { name: "By category", subtitles: ["Expense totals by category", pLabel], tables: [view.categoryTable] },
                      { name: "Monthly", subtitles: ["Monthly expense summary", pLabel], tables: [view.monthlyTable] },
                    ])
                  }
                />
              }
            />
            <div className="grid grid-cols-1 gap-5">
              <ReportTableView table={view.categoryTable} emptyText="No expense categories yet." />
              <ReportTableView table={view.monthlyTable} emptyText="No expenses in this period." />
            </div>
          </>
        )}
      </div>
      {view ? (
        <PrintReport
          title="Expenses — by category"
          subtitles={[pLabel, "Amounts in PKR"]}
          tables={[view.categoryTable, view.monthlyTable]}
        />
      ) : null}
    </>
  );
}
