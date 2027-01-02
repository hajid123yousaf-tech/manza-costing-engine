"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { dateLabel } from "@/lib/ledgers";
import {
  DIRECTIONS,
  STAGES,
  balancesOf,
  daysText,
  errorText,
  invoicedOf,
  loadShipments,
  tradeSummary,
  type PaidRow,
  type ShipmentRow,
  type Sums,
} from "@/lib/trade";
import { StatusPill } from "@/components/inventory/InventoryUI";
import { OverdueSection } from "@/components/trade/OverdueSection";
import { PaymentDialog } from "@/components/trade/PaymentDialog";
import { PaymentBadge, StageBadge, money } from "@/components/trade/TradeUI";
import { Card, EmptyState, ErrorNote, PageHeader, Pill, SectionHeading, Spinner, SuccessNote } from "@/components/ui";

/** Why a posted shipment needs attention. */
function reasonsFor({ s, pay }: PaidRow): string[] {
  const reasons: string[] = [];
  const reached = (stage: string) => STAGES[s.direction].indexOf(s.stage) >= STAGES[s.direction].indexOf(stage);
  if (pay.state === "overdue") {
    reasons.push(`${s.direction === "export" ? "Payment" : "Our payment"} overdue by ${daysText(-(pay.daysLeft ?? 0))}`);
  }
  if (s.direction === "export" && reached("delivered") && pay.state !== "paid") reasons.push("Delivered but not fully paid");
  // An export needs its GD before it leaves, an import once it has arrived.
  if (!s.gd_no && reached(s.direction === "export" ? "shipped" : "arrived")) reasons.push("No GD number");
  return reasons;
}

export default function TradeOverviewPage() {
  const [shipments, setShipments] = useState<ShipmentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The shipment a payment is recorded for. */
  const [paying, setPaying] = useState<ShipmentRow | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        setShipments(await loadShipments());
      } catch (e) {
        setError(errorText(e, "Could not load the shipments"));
      }
    })();
  }, []);

  async function onPaid(message: string, problem: string | null) {
    let failed = problem;
    try {
      setShipments(await loadShipments());
    } catch (e) {
      failed = failed ?? errorText(e, "The payment was saved, but the overview could not be loaded again");
    }
    setError(failed);
    setNotice(failed ? null : message);
    setPaying(null);
    // The message is at the top of the page.
    if (failed) window.scrollTo({ top: 0 });
  }

  const view = useMemo(() => {
    const summary = tradeSummary(shipments ?? []);
    return {
      ...summary,
      attention: summary.posted
        .map((r) => ({ ...r, reasons: reasonsFor(r) }))
        .filter((r) => r.reasons.length > 0)
        .sort((a, b) => (a.pay.daysLeft ?? 1e6) - (b.pay.daysLeft ?? 1e6)),
      recent: summary.all.slice(0, 8),
    };
  }, [shipments]);

  if (!shipments) return error ? <ErrorNote message={error} /> : <Spinner label="Loading shipments…" />;

  const counted = (n: number) => `${n} ${n === 1 ? "shipment" : "shipments"}`;
  return (
    <div>
      <PageHeader title="Import and Export" description="Shipments, documents and payments." />
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <MoneyCard label="Export receivable outstanding" sums={balancesOf(view.receivable)} note={counted(view.receivable.length)} />
        <MoneyCard label="Export overdue" sums={balancesOf(view.overdue)} note={counted(view.overdue.length)} alert={view.overdue.length > 0} />
        <MoneyCard label="Due in next 7 days" sums={balancesOf(view.dueSoon)} note={`${counted(view.dueSoon.length)}, export payments`} />
        <MoneyCard label="Exports in transit" count={view.inTransit.length} sums={invoicedOf(view.inTransit)} />
        <MoneyCard label="Import payable outstanding" sums={balancesOf(view.payable)} note={counted(view.payable.length)} />
        <MoneyCard label="Imports arriving in next 14 days" count={view.arriving.length} sums={invoicedOf(view.arriving)} />
      </div>

      <OverdueSection title="Overdue export payments by age" direction="export" overdue={view.overdue} onPay={setPaying} />
      {view.importsOverdue.length > 0 ? (
        <OverdueSection title="Overdue import payments" direction="import" overdue={view.importsOverdue} onPay={setPaying} />
      ) : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <section>
          <SectionHeading title={`Needs attention${view.attention.length > 0 ? ` (${view.attention.length})` : ""}`} />
          <Card className="max-h-[36rem] overflow-y-auto">
            {view.attention.length === 0 ? <p className="p-5 text-[0.9rem] text-ink-soft">Nothing needs attention.</p> : null}
            {view.attention.map(({ s, pay, reasons }) => (
              <ShipmentLink key={s.id} s={s} pay={pay}>
                <span className="block text-[0.82rem] font-medium text-danger-ink">{reasons.join(". ")}</span>
              </ShipmentLink>
            ))}
          </Card>
        </section>
        <section>
          <SectionHeading title="Recent shipments" />
          {view.recent.length === 0 ? (
            <EmptyState title="No shipments yet" />
          ) : (
            <Card className="overflow-hidden">
              {view.recent.map(({ s, pay }) => (
                <ShipmentLink key={s.id} s={s} pay={pay}>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-[0.82rem] text-ink-soft">
                    {s.status === "void" ? <StatusPill status="void" /> : <PaymentBadge info={pay} />}
                    <StageBadge stage={s.stage} />
                    {s.shipment_date ? dateLabel(s.shipment_date) : null}
                  </span>
                </ShipmentLink>
              ))}
            </Card>
          )}
        </section>
      </div>
      {paying ? <PaymentDialog shipment={paying} onClose={() => setPaying(null)} onSaved={onPaid} /> : null}
    </div>
  );
}

/** A count, or amounts per currency, with a small line below. */
function MoneyCard({ label, count, sums, note, alert }: { label: string; count?: number; sums: Sums; note?: string; alert?: boolean }) {
  const lines = sums.map((x) => money(x.currency, x.amount));
  const big = count !== undefined ? [String(count)] : lines.length > 0 ? lines : ["0.00"];
  return (
    <Card className="p-5">
      <p className="text-[0.85rem] text-ink-soft">{label}</p>
      {big.map((t) => (
        <p key={t} className={`mt-1 text-[1.25rem] font-bold tabular-nums ${alert ? "text-danger-ink" : "text-ink"}`}>
          {t}
        </p>
      ))}
      <p className="mt-1 text-[0.8rem] text-ink-soft">{note ?? (lines.join(", ") || "None")}</p>
    </Card>
  );
}

function ShipmentLink({ s, pay, children }: PaidRow & { children: React.ReactNode }) {
  return (
    <Link href={`/trade/shipments/${s.id}`} className="block border-b border-hairline px-5 py-3 transition-colors last:border-0 hover:bg-canvas">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-[0.92rem] text-ink">
          <span className="mr-2 font-semibold">{s.shipment_no}</span>
          <Pill>{DIRECTIONS[s.direction].label}</Pill>
        </span>
        <span className="shrink-0 text-[0.85rem] tabular-nums text-ink">
          {pay.balance > 0 && s.status === "posted" ? `Balance ${money(s.currency, pay.balance)}` : money(s.currency, s.invoice_amount)}
        </span>
      </span>
      <span className="block text-[0.85rem] text-ink-soft">{s.party_name || "-"}</span>
      {children}
    </Link>
  );
}
