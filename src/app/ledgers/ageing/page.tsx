"use client";

import { useMemo, useState } from "react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import { dateLabel, payablesAgeingTable, supplierAgeing, todayIso } from "@/lib/ledgers";
import { Button, Card, ErrorNote, Field, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

/**
 * Supplier payables ageing. Payments and debit notes are applied to the oldest
 * bills first (FIFO); a Cr opening balance counts as the oldest bill; void
 * vouchers are ignored. Unpaid amounts are aged from the bill date as on the
 * chosen date.
 */
export default function PayablesAgeingPage() {
  const { data, lookups: L, error, loading } = useLedgerData();
  const today = todayIso();
  const [asOf, setAsOf] = useState(today);
  const [showAll, setShowAll] = useState(false);

  const view = useMemo(() => {
    if (!data || !L || !asOf) return null;
    const rows = data.suppliers
      .map((s) => supplierAgeing(s, data.vouchers, L, asOf, "bill"))
      .filter((r) => showAll ? r.supplier.is_active || r.total > 0 || r.advance > 0 : r.total > 0 || r.advance > 0);
    return { table: payablesAgeingTable(rows), count: rows.length };
  }, [data, L, asOf, showAll]);

  const asOfLabel = dateLabel(asOf || today);
  const subtitles = [`As on ${asOfLabel}`, "Aged from bill date · oldest bills paid first", "Amounts in each supplier's currency · grand total in PKR"];

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Payables ageing"
          description="What we still owe each supplier, by how old the unpaid bills are. Payments and debit notes clear the oldest bills first; the opening balance counts as the oldest bill; void vouchers are ignored."
        />
        {error ? <ErrorNote message={error} /> : null}
        {loading || !view ? (
          error ? null : <Spinner label="Loading ageing…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <div className="flex flex-wrap items-end gap-4">
                <div className="w-[12rem]">
                  <Field label="As on">
                    <input
                      type="date"
                      className="field"
                      value={asOf}
                      max={today}
                      onChange={(e) => setAsOf(e.target.value)}
                    />
                  </Field>
                </div>
                {asOf !== today ? (
                  <Button variant="ghost" onClick={() => setAsOf(today)}>
                    Today
                  </Button>
                ) : null}
                <label className="flex items-center gap-2 pb-2.5 text-[0.88rem] text-ink-soft">
                  <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                  Show active suppliers with nothing due
                </label>
              </div>
            </Card>

            <SectionHeading
              title={`${view.count} supplier${view.count === 1 ? "" : "s"}`}
              description={subtitles.join(" · ")}
              action={
                <ExportButtons
                  onPrint={() => window.print()}
                  onExcel={() =>
                    downloadReportExcel(`Payables ageing ${asOf}`, [
                      { name: "Ageing", subtitles: ["Supplier payables ageing", ...subtitles], tables: [view.table] },
                    ])
                  }
                />
              }
            />
            <ReportTableView table={view.table} emptyText="Nothing is payable to any supplier on this date." />
          </>
        )}
      </div>
      {view ? <PrintReport title="Supplier payables ageing" subtitles={subtitles} tables={[view.table]} landscape /> : null}
    </>
  );
}
