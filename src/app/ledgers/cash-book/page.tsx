"use client";

import { useMemo, useState } from "react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  buildLedger,
  cashEntries,
  dateLabel,
  fmtBal,
  ledgerTable,
  num,
  periodFor,
  periodLabel,
  type Period,
} from "@/lib/ledgers";
import { ButtonLink, Card, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";

export default function CashBookPage() {
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = useState<Period>(periodFor("this_month"));

  const view = useMemo(() => {
    if (!data || !L) return null;
    const ledger = buildLedger(num(data.settings?.cash_opening_balance), cashEntries(data.vouchers, L), period);
    return { ledger, table: ledgerTable(ledger) };
  }, [data, L, period]);

  const pLabel = periodLabel(period);
  const openingNote = data?.settings?.cash_opening_date
    ? `Cash opening balance ${fmtBal(num(data.settings.cash_opening_balance))} as of ${dateLabel(data.settings.cash_opening_date)}`
    : `Cash opening balance ${fmtBal(num(data?.settings?.cash_opening_balance))}`;

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Cash book" description="All cash receipts (Dr) and payments (Cr), in PKR.">
          <ButtonLink href="/ledgers/settings" variant="ghost">
            Opening balance
          </ButtonLink>
        </PageHeader>
        {error ? <ErrorNote message={error} /> : null}
        {loading || !view ? (
          error ? null : <Spinner label="Loading cash book…" />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <PeriodFilter period={period} onChange={setPeriod} />
            </Card>
            <SectionHeading
              title={`Closing cash ${fmtBal(view.ledger.closing)}`}
              description={`${pLabel} · ${openingNote}`}
              action={
                <ExportButtons
                  onPrint={() => window.print()}
                  onExcel={() =>
                    downloadReportExcel(`Cash book ${pLabel}`, [
                      { name: "Cash book", subtitles: ["Cash book", `${pLabel} · Amounts in PKR`], tables: [view.table] },
                    ])
                  }
                />
              }
            />
            <ReportTableView table={view.table} />
          </>
        )}
      </div>
      {view ? <PrintReport title="Cash book" subtitles={[pLabel, "Amounts in PKR"]} tables={[view.table]} /> : null}
    </>
  );
}
