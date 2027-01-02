"use client";

import { useEffect, useMemo, useState } from "react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  bankBook,
  bankEntries,
  bookTable,
  dateLabel,
  fmtBal,
  num,
  periodLabel,
} from "@/lib/ledgers";
import { ButtonLink, Card, EmptyState, ErrorNote, PageHeader, SectionHeading, Spinner } from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, ReportTableView, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";

export default function BankBookPage() {
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = usePeriod("this_month");
  const { mode: printing, print } = usePrintMode("report");
  const [picked, setPicked] = useState<string>("");

  // Preselect from ?account= (links from the Ledgers overview). Read directly
  // rather than via useSearchParams so the page needs no Suspense boundary.
  useEffect(() => {
    void (async () => {
      const id = new URLSearchParams(window.location.search).get("account");
      if (id) setPicked(id);
    })();
  }, []);

  const accountId = picked || data?.banks.find((b) => b.is_active)?.id || data?.banks[0]?.id || "";
  const account = data?.banks.find((b) => b.id === accountId) ?? null;

  const entries = useMemo(
    () => (data && L && account ? bankEntries(account, data.vouchers, L) : null),
    [data, L, account],
  );
  const view = useMemo(() => {
    if (!account || !entries) return null;
    const ledger = bankBook(account, entries, period);
    return { ledger, table: bookTable(ledger) };
  }, [account, entries, period]);

  const pLabel = periodLabel(period);
  const accountLabel = account
    ? `${account.name}${account.bank_name ? ` — ${account.bank_name}` : ""}${account.account_number ? ` (${account.account_number})` : ""}`
    : "";

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Bank book" description="Receipts (Dr) and payments (Cr) for one bank account." />
        {error ? <ErrorNote message={error} /> : null}
        {loading || !data ? (
          error ? null : <Spinner label="Loading bank book…" />
        ) : data.banks.length === 0 ? (
          <EmptyState
            title="No bank accounts yet"
            description="Add your bank accounts and their opening balances first."
            action={<ButtonLink href="/ledgers/settings" variant="primary">Go to settings</ButtonLink>}
          />
        ) : (
          <>
            <Card className="mb-5 p-5">
              <div className="flex flex-col gap-4">
                <select className="field max-w-[22rem]" value={accountId} onChange={(e) => setPicked(e.target.value)} aria-label="Bank account">
                  {data.banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                      {b.bank_name ? ` (${b.bank_name})` : ""}
                      {b.is_active ? "" : " — inactive"}
                    </option>
                  ))}
                </select>
                <PeriodFilter period={period} onChange={setPeriod} />
              </div>
            </Card>
            {account && view ? (
              <>
                <SectionHeading
                  title={`Closing balance ${account.currency} ${fmtBal(view.ledger.closing)}`}
                  description={`${accountLabel} · ${pLabel} · Opening ${fmtBal(num(account.opening_balance))}${account.opening_date ? ` as of ${dateLabel(account.opening_date)}` : ""}`}
                  action={
                    <ExportButtons
                      onPrint={() => print()}
                      onExcel={() =>
                        downloadReportExcel(`Bank book ${account.name} ${pLabel}`, [
                          {
                            name: account.name,
                            subtitles: [`Bank book — ${accountLabel}`, `${pLabel} · Amounts in ${account.currency}`],
                            tables: [view.table],
                          },
                        ])
                      }
                    />
                  }
                />
                <ReportTableView table={view.table} />
              </>
            ) : null}
          </>
        )}
      </div>
      {printing && account && view ? (
        <PrintReport
          title={`Bank book — ${accountLabel}`}
          subtitles={[pLabel, `Amounts in ${account.currency}`]}
          tables={[view.table]}
        />
      ) : null}
    </>
  );
}
