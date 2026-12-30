"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { FileText } from "lucide-react";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  ageingModeLabel,
  ageingTable,
  dateLabel,
  fmtBal,
  ledgerTable,
  periodFor,
  periodLabel,
  supplierAgeing,
  supplierBillStatus,
  supplierLedger,
  withBillStatusColumns,
  todayIso,
  type AgeingMode,
  type Period,
} from "@/lib/ledgers";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner } from "@/components/ui";
import {
  AgeFromToggle,
  ExportButtons,
  PeriodFilter,
  PrintReport,
  ReportTableView,
  StatementPrint,
  usePrintMode,
} from "@/components/ledgers/LedgerUI";

type PrintMode = "ledger" | "statement" | "ageing";

export default function SupplierLedgerPage() {
  const params = useParams<{ id: string }>();
  const { data, lookups: L, error, loading } = useLedgerData();
  const [period, setPeriod] = useState<Period>(periodFor("this_fy"));
  const { mode, print } = usePrintMode<PrintMode>("ledger");
  const [ageMode, setAgeMode] = useState<AgeingMode>("bill");

  const supplier = data?.suppliers.find((s) => s.id === params.id) ?? null;

  const view = useMemo(() => {
    if (!data || !L || !supplier) return null;
    const ledger = supplierLedger(supplier, data.vouchers, L, period);
    const foreign = supplier.currency !== "PKR";
    const asOf = todayIso();
    const table = ledgerTable(ledger, { pkrColumn: foreign });
    return {
      ledger,
      table,
      // Ledger view, print and Excel show each purchase bill's FIFO payment status as of today.
      statusTable: withBillStatusColumns(table, ledger, supplierBillStatus(supplier, data.vouchers, L, asOf)),
      asOf,
      ageing: ageingTable([supplierAgeing(supplier, data.vouchers, L, asOf, ageMode)], {
        withSupplier: false,
        mode: ageMode,
      }),
      ageModeLabel: ageingModeLabel(ageMode),
    };
  }, [data, L, supplier, period, ageMode]);

  const pLabel = periodLabel(period);

  function excelLedger() {
    if (!supplier || !view) return;
    downloadReportExcel(`${supplier.name} ledger ${pLabel}`, [
      {
        name: "Ledger",
        subtitles: [`Supplier ledger — ${supplier.name}`, `${pLabel} · Amounts in ${supplier.currency}`],
        tables: [view.statusTable],
      },
    ]);
  }

  function excelStatement() {
    if (!supplier || !view) return;
    downloadReportExcel(`Statement of Account ${supplier.name} ${pLabel}`, [
      {
        name: "Statement",
        subtitles: ["STATEMENT OF ACCOUNT"],
        info: [
          { label: "Supplier", value: supplier.name },
          { label: "Address", value: supplier.address || "—" },
          ...(supplier.ntn ? [{ label: "NTN", value: supplier.ntn }] : []),
          { label: "Period", value: pLabel },
          { label: "Currency", value: supplier.currency },
        ],
        tables: [view.table],
        footer: [
          "",
          "______________________          ______________________          ______________________",
          "Prepared by                              Checked by                               Supplier's acknowledgement",
        ],
      },
    ]);
  }

  function excelAgeing() {
    if (!supplier || !view) return;
    downloadReportExcel(`${supplier.name} ageing ${view.asOf}`, [
      {
        name: "Ageing",
        subtitles: [`Supplier ageing — ${supplier.name}`, `As of ${dateLabel(view.asOf)} · ${view.ageModeLabel}`],
        tables: [view.ageing],
      },
    ]);
  }

  return (
    <>
      <div className="print:hidden">
        {error ? <ErrorNote message={error} /> : null}
        {loading ? (
          <Spinner label="Loading supplier…" />
        ) : !supplier || !view ? (
          error ? null : (
            <Card className="p-6">
              <p className="mb-4 text-ink">Supplier not found.</p>
              <ButtonLink href="/ledgers/suppliers">Back to suppliers</ButtonLink>
            </Card>
          )
        ) : (
          <>
            <PageHeader
              title={supplier.name}
              description={[supplier.category, supplier.contact_person, supplier.phone].filter(Boolean).join(" · ") || "Supplier ledger"}
            >
              {!supplier.is_active ? <Pill>Inactive</Pill> : null}
              <ButtonLink href="/ledgers/suppliers" variant="ghost">
                All suppliers
              </ButtonLink>
            </PageHeader>

            <div className="mb-6 grid grid-cols-1 gap-5 sm:grid-cols-3">
              <Card className="p-5">
                <p className="text-[0.8rem] font-medium text-ink-soft">Opening ({pLabel})</p>
                <p className="mt-1 text-[1.3rem] font-bold tabular-nums text-ink">
                  {supplier.currency} {fmtBal(view.ledger.opening)}
                </p>
              </Card>
              <Card className="p-5">
                <p className="text-[0.8rem] font-medium text-ink-soft">Closing balance</p>
                <p className="mt-1 text-[1.3rem] font-bold tabular-nums text-ink">
                  {supplier.currency} {fmtBal(view.ledger.closing)}
                </p>
                <p className="text-[0.78rem] text-ink-soft">Cr = we owe the supplier · Dr = supplier owes us</p>
              </Card>
              <Card className="p-5">
                <p className="text-[0.8rem] font-medium text-ink-soft">Details</p>
                <p className="mt-1 text-[0.88rem] text-ink">{supplier.address || "No address"}</p>
                <p className="text-[0.82rem] text-ink-soft">
                  {supplier.ntn ? `NTN ${supplier.ntn} · ` : ""}Currency {supplier.currency}
                </p>
              </Card>
            </div>

            <Card className="mb-5 p-5">
              <PeriodFilter period={period} onChange={setPeriod} />
            </Card>

            <SectionHeading
              title="Supplier ledger"
              description={`${pLabel} · Amounts in ${supplier.currency}${supplier.currency !== "PKR" ? " with PKR equivalent" : ""} · Bill status as of ${dateLabel(view.asOf)}, payments applied to the oldest bills first`}
              action={
                <ExportButtons onPrint={() => print("ledger")} onExcel={excelLedger}>
                  <Button onClick={() => print("statement")}>
                    <FileText size={16} /> Statement of Account
                  </Button>
                  <Button onClick={excelStatement}>Statement Excel</Button>
                </ExportButtons>
              }
            />
            <ReportTableView table={view.statusTable} className="mb-8" />

            <SectionHeading
              title="Ageing"
              description={`Outstanding as of ${dateLabel(view.asOf)} · ${view.ageModeLabel}, oldest bills settled first.`}
              action={<ExportButtons onPrint={() => print("ageing")} onExcel={excelAgeing} />}
            />
            <div className="mb-4">
              <AgeFromToggle mode={ageMode} onChange={setAgeMode} />
            </div>
            <ReportTableView table={view.ageing} />
          </>
        )}
      </div>

      {supplier && view ? (
        mode === "statement" ? (
          <StatementPrint
            supplierName={supplier.name}
            address={supplier.address}
            ntn={supplier.ntn}
            currency={supplier.currency}
            period={pLabel}
            table={view.table}
          />
        ) : mode === "ageing" ? (
          <PrintReport
            title={`Supplier ageing — ${supplier.name}`}
            subtitles={[`As of ${dateLabel(view.asOf)}`, view.ageModeLabel, `Amounts in ${supplier.currency}`]}
            tables={[view.ageing]}
          />
        ) : (
          <PrintReport
            title={`Supplier ledger — ${supplier.name}`}
            subtitles={[pLabel, `Amounts in ${supplier.currency}`, `Bill status as of ${dateLabel(view.asOf)}`]}
            tables={[view.statusTable]}
          />
        )
      ) : null}
    </>
  );
}
