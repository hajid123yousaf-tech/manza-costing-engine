"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { dateLabel, fmtAmt } from "@/lib/ledgers";
import {
  DIRECTIONS,
  STAGES,
  addDays,
  byCurrency,
  daysText,
  errorText,
  karachiToday,
  loadShipments,
  paymentInfo,
  type PaymentInfo,
  type ShipmentRow,
} from "@/lib/trade";
import { StatusPill, TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PaymentBadge, StageBadge, money } from "@/components/trade/TradeUI";
import { Card, EmptyState, ErrorNote, PageHeader, Pill, SectionHeading, Spinner } from "@/components/ui";

type Row = { s: ShipmentRow; pay: PaymentInfo };
type Sums = { currency: string; amount: number }[];

const BUCKETS = [
  { label: "1 to 30", from: 1, to: 30 },
  { label: "31 to 60", from: 31, to: 60 },
  { label: "61 to 90", from: 61, to: 90 },
  { label: "Over 90", from: 91, to: Infinity },
];

const balances = (rows: Row[]): Sums =>
  byCurrency(
    rows.map(({ s, pay }) => ({ currency: s.currency, balance: pay.balance })),
    (r) => r.balance,
  );
const overdueDays = (r: Row) => -(r.pay.daysLeft ?? 0);

/** Why a posted shipment needs attention. */
function reasonsFor({ s, pay }: Row): string[] {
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

  useEffect(() => {
    void (async () => {
      try {
        setShipments(await loadShipments());
      } catch (e) {
        setError(errorText(e, "Could not load the shipments"));
      }
    })();
  }, []);

  const view = useMemo(() => {
    const today = karachiToday();
    const all: Row[] = (shipments ?? []).map((s) => ({ s, pay: paymentInfo(s, today) }));
    const posted = all.filter(({ s }) => s.status === "posted");
    const exports = posted.filter(({ s }) => s.direction === "export");
    const imports = posted.filter(({ s }) => s.direction === "import");
    const open = (rows: Row[]) => rows.filter(({ pay }) => pay.balance > 0);
    const overdue = exports.filter(({ pay }) => pay.state === "overdue");
    const buckets = BUCKETS.map((b) => balances(overdue.filter((r) => overdueDays(r) >= b.from && overdueDays(r) <= b.to)));
    return {
      receivable: open(exports),
      overdue,
      dueSoon: open(exports).filter(({ pay }) => pay.daysLeft !== null && pay.daysLeft >= 0 && pay.daysLeft <= 7),
      inTransit: exports.filter(({ s }) => s.stage === "shipped"),
      payable: open(imports),
      arriving: imports.filter(
        ({ s }) => (s.stage === "ordered" || s.stage === "shipped") && !!s.eta_date && s.eta_date >= today && s.eta_date <= addDays(today, 14),
      ),
      ageing: balances(overdue).map((total) => ({
        ...total,
        buckets: buckets.map((sums) => sums.find((x) => x.currency === total.currency)?.amount ?? 0),
      })),
      attention: posted
        .map((r) => ({ ...r, reasons: reasonsFor(r) }))
        .filter((r) => r.reasons.length > 0)
        .sort((a, b) => (a.pay.daysLeft ?? 1e6) - (b.pay.daysLeft ?? 1e6)),
      recent: all.slice(0, 8),
    };
  }, [shipments]);

  if (!shipments) return error ? <ErrorNote message={error} /> : <Spinner label="Loading shipments…" />;

  const invoiced = (rows: Row[]) => byCurrency(rows.map(({ s }) => s), (s) => s.invoice_amount);
  const counted = (n: number) => `${n} ${n === 1 ? "shipment" : "shipments"}`;
  return (
    <div>
      <PageHeader title="Import and Export" description="Shipments, documents and payments." />

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <MoneyCard label="Export receivable outstanding" sums={balances(view.receivable)} note={counted(view.receivable.length)} />
        <MoneyCard label="Export overdue" sums={balances(view.overdue)} note={counted(view.overdue.length)} alert={view.overdue.length > 0} />
        <MoneyCard label="Due in next 7 days" sums={balances(view.dueSoon)} note={`${counted(view.dueSoon.length)}, export payments`} />
        <MoneyCard label="Exports in transit" count={view.inTransit.length} sums={invoiced(view.inTransit)} />
        <MoneyCard label="Import payable outstanding" sums={balances(view.payable)} note={counted(view.payable.length)} />
        <MoneyCard label="Imports arriving in next 14 days" count={view.arriving.length} sums={invoiced(view.arriving)} />
      </div>

      <SectionHeading title="Overdue export payments by age" description="Days past the due date." />
      <Card className="mb-8 overflow-hidden">
        {view.ageing.length === 0 ? (
          <p className="p-5 text-[0.9rem] text-ink-soft">Nothing is overdue.</p>
        ) : (
          <div className={TABLE_SCROLL}>
            <table className="w-full text-right text-[0.9rem]">
              <thead>
                <tr className="text-[0.78rem] text-ink-soft">
                  <th className="px-4 py-3 text-left font-medium">Currency</th>
                  {BUCKETS.map((b) => (
                    <th key={b.label} className="whitespace-nowrap px-4 py-3 font-medium">
                      {b.label}
                    </th>
                  ))}
                  <th className="px-4 py-3 font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {view.ageing.map((r) => (
                  <tr key={r.currency} className="border-b border-hairline tabular-nums last:border-0">
                    <td className="px-4 py-3 text-left font-medium text-ink">{r.currency}</td>
                    {r.buckets.map((n, i) => (
                      <td key={BUCKETS[i].label} className="px-4 py-3 text-ink-soft">
                        {n ? fmtAmt(n) : "-"}
                      </td>
                    ))}
                    <td className="px-4 py-3 font-bold text-ink">{fmtAmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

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

function ShipmentLink({ s, pay, children }: Row & { children: React.ReactNode }) {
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
