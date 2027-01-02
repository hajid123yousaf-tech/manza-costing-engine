"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Check, Printer } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/lib/format";
import { dateLabel, fmtAmt, num, voidedText } from "@/lib/ledgers";
import { qtyText } from "@/lib/inventory";
import {
  COSTS,
  DIRECTIONS,
  STAGES,
  clearShipments,
  commonUnit,
  daysText,
  errorText,
  isDate,
  karachiToday,
  landedCost,
  lineTotals,
  loadShipment,
  modeText,
  paymentInfo,
  stageLabel,
  type LoadedShipment,
  type Shipment,
  type ShipmentLine,
  type TradePayment,
} from "@/lib/trade";
import { loadTradeHistory, type TradeHistory } from "@/lib/tradeHistory";
import { usePrintMode } from "@/components/ledgers/LedgerUI";
import { Dialog, StatusPill, TABLE_SCROLL, Tabs, VoidDialog } from "@/components/inventory/InventoryUI";
import { ShipmentPrint, type TradePrint } from "@/components/trade/ShipmentPrints";
import { Details, PaymentBadge, money } from "@/components/trade/TradeUI";
import { Button, ButtonLink, Card, ErrorNote, Field, PageHeader, Pill, Spinner, SuccessNote, cn } from "@/components/ui";

const SAVED_MESSAGES: Record<string, string> = { new: "Shipment saved.", edit: "Changes saved." };

type Tab = "items" | "documents" | "payments" | "history";
const TABS: { value: Tab; label: string }[] = [
  { value: "items", label: "Items" },
  { value: "documents", label: "Documents" },
  { value: "payments", label: "Payments" },
  { value: "history", label: "History" },
];

type OpenDialog = { kind: "void" } | { kind: "pay" } | { kind: "voidPayment"; payment: TradePayment } | null;

export default function ShipmentPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const canAdd = can("trade", "add");
  const canEdit = can("trade", "edit");
  /** undefined while loading, null when there is no such shipment. */
  const [data, setData] = useState<LoadedShipment | null | undefined>(undefined);
  const [history, setHistory] = useState<TradeHistory | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("items");
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [busy, setBusy] = useState(false);
  const { mode, print } = usePrintMode<TradePrint>("summary");

  const load = useCallback(async () => {
    const readHistory = async () => {
      try {
        setHistory(await loadTradeHistory(id));
        setHistoryError(null);
      } catch (e) {
        setHistoryError(errorText(e, "Could not load the history"));
      }
    };
    const readShipment = async () => {
      try {
        setData(await loadShipment(id));
      } catch (e) {
        setError(errorText(e, "Could not load the shipment"));
      }
    };
    await Promise.all([readShipment(), readHistory()]);
  }, [id]);

  useEffect(() => {
    void (async () => {
      // The form sends ?saved= here. Drop it, so a refresh does not repeat the message.
      const saved = new URLSearchParams(window.location.search).get("saved");
      if (saved) window.history.replaceState(null, "", window.location.pathname);
      await load();
      if (saved) setNotice(SAVED_MESSAGES[saved] ?? null);
    })();
  }, [load]);

  /** Changes one row, then loads the page again. Returns an error message, or null when it worked. */
  async function change(table: "trade_shipments" | "trade_payments", rowId: string, patch: Record<string, unknown>, done: string): Promise<string | null> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const saved = await rowsOf(supabase.from(table).update(patch).eq("id", rowId).select("id"));
      if (saved.length === 0) throw new Error("The change was not saved");
      clearShipments();
      await load();
      setDialog(null);
      setNotice(done);
      return null;
    } catch (e) {
      return errorText(e, "The change was not saved");
    } finally {
      setBusy(false);
    }
  }

  /** The same for a button on the page, which has no dialog to show the error in. */
  const changeHere = async (...args: Parameters<typeof change>) => setError(await change(...args));

  if (!data) {
    return (
      <>
        {error ? <ErrorNote message={error} /> : null}
        {data === null ? (
          <Card className="p-6">
            <p className="mb-4 text-ink">Shipment not found.</p>
            <ButtonLink href="/trade">Back to the overview</ButtonLink>
          </Card>
        ) : error ? null : (
          <Spinner label="Loading shipment…" />
        )}
      </>
    );
  }

  const { shipment: s, lines, payments } = data;
  const info = DIRECTIONS[s.direction];
  const posted = s.status === "posted";
  const pay = paymentInfo(s);
  const edited = history?.lastEdit;

  return (
    <>
      <div className="print:hidden">
        {/* Loads the letterhead logo before the first print. */}
        <Image src="/manza-logo-white.png" alt="" width={1} height={1} loading="eager" unoptimized className="absolute opacity-0" />
        <PageHeader title={s.shipment_no}>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink href={info.href} variant="ghost">
              Back to {info.list}
            </ButtonLink>
            {canAdd ? <ButtonLink href={`/trade/shipments/new?from=${id}`}>Duplicate</ButtonLink> : null}
            {canEdit && !posted ? (
              <Button
                disabled={busy}
                onClick={() => void changeHere("trade_shipments", id, { status: "posted", void_reason: null }, "Shipment restored.")}
              >
                Restore
              </Button>
            ) : null}
            {canEdit && posted ? (
              <>
                <Button variant="danger" disabled={busy} onClick={() => setDialog({ kind: "void" })}>
                  Void
                </Button>
                <ButtonLink href={`/trade/shipments/${id}/edit`} variant="primary">
                  Edit
                </ButtonLink>
              </>
            ) : null}
          </div>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        <Card className="mb-5 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone="dark">{info.label}</Pill>
            <StatusPill status={s.status} />
            <span className="text-[1.05rem] font-semibold text-ink">{s.party_name || "-"}</span>
          </div>
          <div className="mt-2 text-[0.84rem] text-ink-soft">
            <p>
              Created by {s.created_by_email || "-"} on {formatDateTime(s.created_at)}
            </p>
            {!posted ? <p className="text-danger-ink">{voidedText(s)}</p> : null}
            {edited ? (
              <p>
                Edited by {edited.user} on {formatDateTime(edited.at)}
              </p>
            ) : null}
          </div>
          <StageStepper
            shipment={s}
            onChoose={
              canEdit && posted && !busy
                ? (stage) => void changeHere("trade_shipments", id, { stage }, `Stage changed to ${stageLabel(stage)}.`)
                : undefined
            }
          />
        </Card>

        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Invoice amount" value={money(s.currency, s.invoice_amount)} />
          <Stat label="Paid" value={money(s.currency, s.amount_paid)} />
          <Stat label="Balance" value={money(s.currency, pay.balance)}>
            <PaymentBadge info={pay} />
          </Stat>
          <Stat label="Due date" value={s.due_date ? dateLabel(s.due_date) : "-"}>
            {pay.daysLeft !== null && pay.state !== null && pay.state !== "paid" ? (
              <span className={pay.daysLeft < 0 ? "font-medium text-danger-ink" : undefined}>
                {pay.daysLeft < 0 ? `${daysText(-pay.daysLeft)} overdue` : pay.daysLeft === 0 ? "Due today" : `in ${daysText(pay.daysLeft)}`}
              </span>
            ) : null}
          </Stat>
        </div>

        <div className="mb-4">
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
        </div>
        {tab === "items" ? <ItemsTab shipment={s} lines={lines} /> : null}
        {tab === "documents" ? <DocumentsTab shipment={s} lines={lines} onPrint={print} /> : null}
        {tab === "payments" ? (
          <PaymentsTab
            shipment={s}
            payments={payments}
            busy={busy}
            onRecord={canAdd && posted ? () => setDialog({ kind: "pay" }) : undefined}
            onVoid={canEdit ? (payment) => setDialog({ kind: "voidPayment", payment }) : undefined}
            onRestore={
              canEdit
                ? (p) => void changeHere("trade_payments", p.id, { status: "posted", void_reason: null }, "Payment restored.")
                : undefined
            }
          />
        ) : null}
        {tab === "history" ? <HistoryTab history={history} error={historyError} /> : null}
      </div>

      {dialog?.kind === "void" ? (
        <VoidDialog
          title={`Void ${s.shipment_no}`}
          text="Void this shipment? It will no longer count in any total."
          confirmLabel="Void shipment"
          onVoid={(reason) => change("trade_shipments", id, { status: "void", void_reason: reason }, "Shipment voided.")}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "voidPayment" ? (
        <VoidDialog
          title="Void payment"
          text={`Void the payment of ${money(s.currency, dialog.payment.amount)} from ${dateLabel(dialog.payment.payment_date)}?`}
          confirmLabel="Void payment"
          onVoid={(reason) => change("trade_payments", dialog.payment.id, { status: "void", void_reason: reason }, "Payment voided.")}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "pay" ? (
        <PaymentDialog
          shipment={s}
          balance={pay.balance}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            clearShipments();
            await load();
            setDialog(null);
            setError(null);
            setNotice("Payment recorded.");
          }}
        />
      ) : null}

      {mode ? (
        <div className="hidden print:block">
          <ShipmentPrint print={mode} data={data} />
        </div>
      ) : null}
    </>
  );
}

/* ---------- Header parts ---------- */

/** The stages in order. They are buttons when `onChoose` is given. */
function StageStepper({ shipment, onChoose }: { shipment: Shipment; onChoose?: (stage: string) => void }) {
  const stages = STAGES[shipment.direction];
  const now = stages.indexOf(shipment.stage);
  return (
    <ol className="mt-5 flex flex-wrap gap-2" aria-label="Stage">
      {stages.map((stage, i) => (
        <li key={stage} className="min-w-[6.5rem] flex-1">
          <button
            type="button"
            disabled={!onChoose || i === now}
            aria-current={i === now ? "step" : undefined}
            onClick={() => onChoose?.(stage)}
            className={cn(
              "flex w-full items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[0.84rem] font-medium transition-colors",
              i === now ? "bg-ink text-white" : i < now ? "bg-mint text-ink" : "bg-canvas text-ink-soft",
              onChoose && i !== now ? "cursor-pointer hover:ring-2 hover:ring-ink/20" : "cursor-default",
            )}
          >
            {i < now ? <Check size={14} /> : null}
            {stageLabel(stage)}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <Card className="p-5">
      <p className="text-[0.85rem] text-ink-soft">{label}</p>
      <p className="mt-1 text-[1.15rem] font-bold tabular-nums text-ink">{value}</p>
      {children ? <div className="mt-1 text-[0.82rem] text-ink-soft">{children}</div> : null}
    </Card>
  );
}

/* ---------- Items ---------- */

function ItemsTab({ shipment: s, lines }: { shipment: Shipment; lines: ShipmentLine[] }) {
  const totals = lineTotals(lines);
  const unit = commonUnit(lines);
  const th = "whitespace-nowrap px-4 py-3 font-medium";
  const number = "whitespace-nowrap px-4 py-2.5 text-right tabular-nums";
  return (
    <Card className="overflow-hidden">
      <div className={TABLE_SCROLL}>
        <table className="w-full text-left text-[0.88rem]">
          <thead>
            <tr className="text-[0.78rem] text-ink-soft">
              <th className={th}>No</th>
              <th className={th}>Description</th>
              <th className={th}>HS code</th>
              <th className={cn(th, "text-right")}>Quantity</th>
              <th className={cn(th, "text-right")}>Unit price</th>
              <th className={cn(th, "text-right")}>Amount ({s.currency})</th>
              <th className={cn(th, "text-right")}>Cartons</th>
              <th className={cn(th, "text-right")}>Net weight</th>
              <th className={cn(th, "text-right")}>Gross weight</th>
              <th className={cn(th, "text-right")}>CBM</th>
              <th className={th}>Pack detail</th>
            </tr>
          </thead>
          <tbody className="text-ink-soft">
            {lines.map((l, i) => (
              <tr key={l.id} className="border-b border-hairline align-top">
                <td className="px-4 py-2.5">{i + 1}</td>
                <td className="min-w-[12rem] px-4 py-2.5 font-medium text-ink">{l.description}</td>
                <td className="px-4 py-2.5">{l.hs_code || "-"}</td>
                <td className={number}>
                  {qtyText(num(l.quantity))} {l.unit}
                </td>
                <td className={number}>{num(l.unit_price).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
                <td className={cn(number, "text-ink")}>{fmtAmt(num(l.amount))}</td>
                <td className={number}>{qtyText(num(l.cartons))}</td>
                <td className={number}>{qtyText(num(l.net_weight))}</td>
                <td className={number}>{qtyText(num(l.gross_weight))}</td>
                <td className={number}>{qtyText(num(l.cbm))}</td>
                <td className="px-4 py-2.5">{l.pack_detail || "-"}</td>
              </tr>
            ))}
            {lines.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center">
                  No lines on this shipment.
                </td>
              </tr>
            ) : (
              <tr className="bg-canvas font-semibold text-ink">
                <td />
                <td className="px-4 py-2.5" colSpan={2}>
                  Total
                </td>
                <td className={number}>{unit ? `${qtyText(totals.quantity)} ${unit}` : ""}</td>
                <td />
                <td className={number}>{fmtAmt(totals.amount)}</td>
                <td className={number}>{qtyText(totals.cartons)}</td>
                <td className={number}>{qtyText(totals.net_weight)}</td>
                <td className={number}>{qtyText(totals.gross_weight)}</td>
                <td className={number}>{qtyText(totals.cbm)}</td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Documents ---------- */

function DocumentsTab({ shipment: s, lines, onPrint }: { shipment: Shipment; lines: ShipmentLine[]; onPrint: (p: TradePrint) => void }) {
  const isExport = s.direction === "export";
  const checks = isExport
    ? [
        { label: "Commercial invoice", done: !!s.invoice_no, detail: s.invoice_no },
        { label: "Packing list", done: lines.some((l) => num(l.cartons) > 0), detail: `${qtyText(num(s.total_cartons))} cartons` },
        { label: "Bill of lading", done: !!s.bl_no, detail: s.bl_no },
        { label: "GD", done: !!s.gd_no, detail: s.gd_no },
        ...(s.lc_no ? [{ label: "LC", done: true, detail: s.lc_no }] : []),
      ]
    : [
        { label: "Bill of lading", done: !!s.bl_no, detail: s.bl_no },
        { label: "GD", done: !!s.gd_no, detail: s.gd_no },
        { label: "Invoice", done: !!s.invoice_no, detail: s.invoice_no },
      ];
  const date = (iso: string | null) => (iso ? dateLabel(iso) : null);
  const landed = landedCost(s);
  return (
    <div className="space-y-5">
      <Card className="p-5">
        <ul className="divide-y divide-hairline">
          {checks.map((c) => (
            <li key={c.label} className="flex items-center justify-between gap-3 py-2.5 text-[0.9rem]">
              <span className="text-ink">{c.label}</span>
              {c.done ? (
                <span className="flex items-center gap-1.5 font-medium text-[#15803d]">
                  {c.detail} <Check size={17} aria-label="Done" />
                </span>
              ) : (
                <span className="text-ink-soft">Pending</span>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          {isExport ? (
            <>
              <Button onClick={() => onPrint("invoice")}>
                <Printer size={16} /> Print Commercial Invoice
              </Button>
              <Button onClick={() => onPrint("packing")}>
                <Printer size={16} /> Print Packing List
              </Button>
            </>
          ) : null}
          <Button onClick={() => onPrint("summary")}>
            <Printer size={16} /> Print Shipment Summary
          </Button>
        </div>
      </Card>
      <Card className="p-5">
        <Details
          items={[
            { label: "Invoice date", value: date(s.invoice_date) },
            { label: "BL date", value: date(s.bl_date) },
            { label: "GD date", value: date(s.gd_date) },
            { label: "PO no", value: s.po_no },
            ...(isExport ? [{ label: "Order", value: s.orders?.order_no }] : []),
            { label: "Incoterm", value: s.incoterm },
            { label: "Transport mode", value: modeText(s.transport_mode) },
            { label: "Country", value: s.country },
            { label: "Port of loading", value: s.port_of_loading },
            { label: "Port of discharge", value: s.port_of_discharge },
            { label: "Shipment date", value: date(s.shipment_date) },
            { label: "ETA", value: date(s.eta_date) },
            { label: isExport ? "Delivery date" : "Arrival date", value: date(s.delivery_date) },
            { label: "Vessel", value: s.vessel },
            { label: "Container no", value: s.container_no },
            { label: "Seal no", value: s.seal_no },
            { label: "Shipping marks", value: s.marks },
            { label: "Payment terms", value: s.payment_terms },
            { label: "Exchange rate to PKR", value: String(num(s.exchange_rate)) },
            { label: "Bank details", value: s.bank_details },
            { label: "Remarks", value: s.remarks },
            ...(isExport
              ? []
              : [
                  ...COSTS.map((c) => ({ label: `${c.label} (PKR)`, value: fmtAmt(num(s[c.key])) })),
                  { label: "Total landed cost (PKR)", value: fmtAmt(landed.total) },
                ]),
          ]}
        />
      </Card>
    </div>
  );
}

/* ---------- Payments ---------- */

function PaymentsTab({
  shipment: s,
  payments,
  busy,
  onRecord,
  onVoid,
  onRestore,
}: {
  shipment: Shipment;
  payments: TradePayment[];
  busy: boolean;
  /** Left out when the user may not do it. */
  onRecord?: () => void;
  onVoid?: (p: TradePayment) => void;
  onRestore?: (p: TradePayment) => void;
}) {
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[0.86rem] text-ink-soft">For information only. Payments here do not post to the cash or bank ledgers.</p>
        {onRecord ? (
          <Button variant="primary" disabled={busy} onClick={onRecord}>
            Record payment
          </Button>
        ) : null}
      </div>
      <Card className="overflow-hidden">
        <div className={TABLE_SCROLL}>
          <table className="w-full text-left text-[0.88rem]">
            <thead>
              <tr className="text-[0.78rem] text-ink-soft">
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 text-right font-medium">Amount ({s.currency})</th>
                <th className="px-4 py-3 font-medium">Reference</th>
                <th className="px-4 py-3 font-medium">Note</th>
                <th className="px-4 py-3 font-medium">By</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => {
                const isVoid = p.status === "void";
                const cell = cn("px-4 py-2.5 text-ink-soft", isVoid && "line-through opacity-60");
                return (
                  <tr key={p.id} className="border-b border-hairline align-top last:border-0">
                    <td className={cn(cell, "whitespace-nowrap")}>{dateLabel(p.payment_date)}</td>
                    <td className={cn(cell, "whitespace-nowrap text-right font-medium tabular-nums")}>{fmtAmt(num(p.amount))}</td>
                    <td className={cell}>{p.reference || "-"}</td>
                    <td className={cell}>{p.note || "-"}</td>
                    <td className="px-4 py-2.5 text-[0.82rem] text-ink-soft">{p.created_by_email || "-"}</td>
                    <td className="px-4 py-2.5">
                      <StatusPill status={p.status} />
                      {isVoid ? <span className="mt-1 block text-[0.78rem] text-danger-ink">{voidedText(p)}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-1.5 text-right">
                      {isVoid && onRestore ? (
                        <Button variant="ghost" className="px-3 py-1 text-[0.84rem]" disabled={busy} onClick={() => onRestore(p)}>
                          Restore
                        </Button>
                      ) : null}
                      {!isVoid && onVoid ? (
                        <Button variant="ghost" className="px-3 py-1 text-[0.84rem] text-danger-ink" disabled={busy} onClick={() => onVoid(p)}>
                          Void
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-ink-soft">
                    No payments recorded yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function PaymentDialog({
  shipment: s,
  balance,
  onSaved,
  onClose,
}: {
  shipment: Shipment;
  balance: number;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState({ date: karachiToday(), amount: balance > 0 ? String(balance) : "", reference: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!isDate(form.date)) return setError("Enter a date from the year 2000 or later.");
    if (!(Number(form.amount) > 0)) return setError("Enter an amount above 0.");
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from("trade_payments").insert({
      shipment_id: s.id,
      payment_date: form.date,
      amount: Number(form.amount),
      reference: form.reference.trim() || null,
      note: form.note.trim() || null,
    });
    if (err) {
      setBusy(false);
      return setError(err.message);
    }
    await onSaved();
  }

  return (
    <Dialog title="Record payment" onClose={onClose}>
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Date">
          <input type="date" min="2000-01-01" className="field" value={form.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label={`Amount (${s.currency})`}>
          <input type="number" min="0" step="0.01" className="field" value={form.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />
        </Field>
        <Field label="Reference">
          <input className="field" value={form.reference} onChange={(e) => set({ reference: e.target.value })} />
        </Field>
        <Field label="Note">
          <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
      </div>
      {Number(form.amount) > Math.max(balance, 0) ? (
        <p className="mt-3 text-[0.86rem] font-medium text-draft-ink">This is more than the balance of {money(s.currency, balance)}. You can still save it.</p>
      ) : null}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save payment"}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------- History ---------- */

function HistoryTab({ history, error }: { history: TradeHistory | null; error: string | null }) {
  if (error) return <ErrorNote message={error} />;
  if (!history) return <Spinner label="Loading history…" />;
  if (history.entries.length === 0) return <p className="text-[0.9rem] text-ink-soft">No history recorded yet.</p>;
  return (
    <ol className="space-y-3">
      {history.entries.map((h) => (
        <li key={h.id} className="rounded-xl border border-hairline bg-surface p-3 text-[0.86rem]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-semibold text-ink">{h.title}</span>
            <span className="text-[0.78rem] text-ink-soft">{formatDateTime(h.at)}</span>
          </div>
          <p className="break-all text-[0.78rem] text-ink-soft">By {h.user}</p>
          {h.reason ? <p className="mt-1 text-ink">Reason: {h.reason}</p> : null}
          {h.changes.map((c) => (
            <p key={c.field} className="mt-1 whitespace-pre-line break-words text-ink">
              <span className="text-ink-soft">{c.field}:</span> {c.from} to {c.to}
            </p>
          ))}
        </li>
      ))}
    </ol>
  );
}
