"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";
import { dateLabel, fmtAmt } from "@/lib/ledgers";
import {
  AGE_BUCKETS,
  balancesOf,
  daysText,
  overdueAgeing,
  overdueRows,
  receivedLabel,
  type PaidRow,
  type ShipmentRow,
  type TradeDirection,
} from "@/lib/trade";
import { TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { Details, money } from "@/components/trade/TradeUI";
import { Button, Card, SectionHeading, cn } from "@/components/ui";

/** The overdue payments of one direction: the balances by age, and the invoices behind them. */
export function OverdueSection({
  title,
  direction,
  overdue,
  onPay,
}: {
  title: string;
  direction: TradeDirection;
  /** From tradeSummary. */
  overdue: PaidRow[];
  /** Opens the payment dialog. */
  onPay: (s: ShipmentRow) => void;
}) {
  const canAdd = useAuth().can("trade", "add");
  /** The amount that was clicked. */
  const [chosen, setChosen] = useState<{ currency: string; bucket: number } | null>(null);
  const all = useMemo(() => overdueRows(overdue), [overdue]);
  const ageing = useMemo(() => overdueAgeing(all), [all]);

  const matching = chosen ? all.filter((r) => r.bucket === chosen.bucket && r.s.currency === chosen.currency) : [];
  // Everything shows again once the last invoice behind the clicked amount is paid.
  const filter = matching.length > 0 ? chosen : null;
  const rows = filter ? matching : all;

  const personLabel = direction === "export" ? "Buyer" : "Supplier";
  const settledLabel = `${receivedLabel(direction)} and adjustments`;
  const payButton = (s: ShipmentRow) =>
    canAdd ? (
      <Button className="px-3 py-1 text-[0.84rem]" onClick={() => onPay(s)}>
        Record payment
      </Button>
    ) : null;
  const numberLink = (s: ShipmentRow) => (
    <Link href={`/trade/shipments/${s.id}`} className="font-medium text-ink underline underline-offset-2">
      {s.shipment_no}
    </Link>
  );
  const date = (iso: string | null) => (iso ? dateLabel(iso) : "-");
  const th = "whitespace-nowrap px-4 py-3 font-medium";
  const td = "whitespace-nowrap px-4 py-3";

  return (
    <section className="mb-8">
      <SectionHeading title={title} description="Days past the due date. Click an amount to see only its invoices." />
      <Card className="overflow-hidden">
        {all.length === 0 ? (
          <p className="p-5 text-[0.9rem] text-ink-soft">Nothing is overdue.</p>
        ) : (
          <div className={TABLE_SCROLL}>
            <table className="w-full text-right text-[0.9rem]">
              <thead>
                <tr className="text-[0.78rem] text-ink-soft">
                  <th className="px-4 py-3 text-left font-medium">Currency</th>
                  {AGE_BUCKETS.map((b) => (
                    <th key={b.label} className="whitespace-nowrap px-4 py-3 font-medium">
                      {b.label}
                    </th>
                  ))}
                  <th className="px-4 py-3 font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {ageing.map((r) => (
                  <tr key={r.currency} className="border-b border-hairline tabular-nums last:border-0">
                    <td className="px-4 py-3 text-left font-medium text-ink">{r.currency}</td>
                    {r.buckets.map((n, i) => {
                      const active = filter?.bucket === i && filter.currency === r.currency;
                      return (
                        <td key={AGE_BUCKETS[i].label} className="px-4 py-2 text-ink-soft">
                          {n ? (
                            <button
                              type="button"
                              aria-pressed={active}
                              aria-label={`${money(r.currency, n)}, ${AGE_BUCKETS[i].label} days`}
                              className={cn(
                                "rounded-full px-3 py-1 font-medium transition-colors",
                                active ? "bg-ink text-white" : "text-ink underline underline-offset-2 hover:bg-canvas",
                              )}
                              onClick={() => setChosen(active ? null : { currency: r.currency, bucket: i })}
                            >
                              {fmtAmt(n)}
                            </button>
                          ) : (
                            "-"
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-3 font-bold text-ink">{fmtAmt(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {all.length > 0 ? (
        <>
          <div className="mb-3 mt-5 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-[1rem] font-semibold text-ink">
              Overdue invoices{filter ? `, ${filter.currency}, ${AGE_BUCKETS[filter.bucket].label} days` : ""} ({rows.length})
            </h3>
            <Button
              variant={filter ? "secondary" : "primary"}
              className="px-3 py-1 text-[0.84rem]"
              aria-pressed={!filter}
              onClick={() => setChosen(null)}
            >
              Show all
            </Button>
          </div>

          <div className="space-y-3 md:hidden">
            {rows.map(({ s, pay, days }) => (
              <Card key={s.id} className="p-4">
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  {numberLink(s)}
                  <span className="shrink-0 text-[0.85rem] font-medium text-danger-ink">{daysText(days)} overdue</span>
                </div>
                <Details
                  items={[
                    { label: personLabel, value: s.party_name },
                    { label: "Invoice date", value: date(s.invoice_date) },
                    { label: "Due date", value: date(s.due_date) },
                    { label: "Invoice amount", value: money(s.currency, s.invoice_amount) },
                    { label: settledLabel, value: money(s.currency, s.amount_paid) },
                    { label: "Balance", value: money(s.currency, pay.balance) },
                  ]}
                />
                {canAdd ? <div className="mt-3">{payButton(s)}</div> : null}
              </Card>
            ))}
          </div>

          <Card className="hidden overflow-hidden md:block">
            <div className={TABLE_SCROLL}>
              <table className="w-full text-left text-[0.88rem]">
                <thead>
                  <tr className="text-[0.78rem] text-ink-soft">
                    <th className={th}>Invoice no</th>
                    <th className={th}>{personLabel}</th>
                    <th className={th}>Invoice date</th>
                    <th className={th}>Due date</th>
                    <th className={cn(th, "text-right")}>Days overdue</th>
                    <th className={cn(th, "text-right")}>Invoice amount</th>
                    <th className={cn(th, "text-right")}>{settledLabel}</th>
                    <th className={cn(th, "text-right")}>Balance</th>
                    {canAdd ? <th className={th} /> : null}
                  </tr>
                </thead>
                <tbody className="text-ink-soft">
                  {rows.map(({ s, pay, days }) => (
                    <tr key={s.id} className="border-b border-hairline last:border-0">
                      <td className={td}>{numberLink(s)}</td>
                      <td className="min-w-[10rem] px-4 py-3 text-ink">{s.party_name || "-"}</td>
                      <td className={td}>{date(s.invoice_date)}</td>
                      <td className={td}>{date(s.due_date)}</td>
                      <td className={cn(td, "text-right font-medium tabular-nums text-danger-ink")}>{days}</td>
                      <td className={cn(td, "text-right tabular-nums")}>{money(s.currency, s.invoice_amount)}</td>
                      <td className={cn(td, "text-right tabular-nums")}>{money(s.currency, s.amount_paid)}</td>
                      <td className={cn(td, "text-right font-medium tabular-nums text-ink")}>{money(s.currency, pay.balance)}</td>
                      {canAdd ? <td className="whitespace-nowrap px-4 py-2 text-right">{payButton(s)}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-3 text-right text-[0.92rem] font-bold tabular-nums text-ink">
            Total balance:{" "}
            {balancesOf(rows)
              .map((x) => money(x.currency, x.amount))
              .join(", ")}
          </p>
        </>
      ) : null}
    </section>
  );
}
