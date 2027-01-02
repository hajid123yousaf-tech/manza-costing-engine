"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { num, round2 } from "@/lib/ledgers";
import { supabase } from "@/lib/supabase";
import {
  PAYMENT_METHODS,
  clearShipments,
  errorText,
  isDate,
  karachiToday,
  paymentInfo,
  paymentTypeLabel,
  type PaymentMethod,
  type PaymentType,
  type ShipmentRow,
  type TradePayment,
} from "@/lib/trade";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Dialog } from "@/components/inventory/InventoryUI";
import { PaymentBadge, money } from "@/components/trade/TradeUI";
import { Button, ErrorNote, Field } from "@/components/ui";

/** Records a payment or an adjustment of a shipment, or edits `payment`. */
export function PaymentDialog({
  shipment: s,
  payment,
  onSaved,
  onClose,
}: {
  shipment: ShipmentRow;
  /** The posted payment to edit. */
  payment?: TradePayment;
  /** `problem` is set when the payment was saved but the stage was not. */
  onSaved: (message: string, problem: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const { can } = useAuth();
  /** Without this payment itself, when it is edited. */
  const before = round2(paymentInfo(s).balance + num(payment?.amount));
  const [form, setForm] = useState({
    type: payment?.entry_type ?? ("payment" as PaymentType),
    date: payment?.payment_date ?? karachiToday(),
    amount: payment ? String(num(payment.amount)) : before > 0 ? String(before) : "",
    method: payment?.method ?? ("" as PaymentMethod | ""),
    reference: payment?.reference ?? "",
    note: payment?.note ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const draft = useFormDraft(`payment:${s.id}`, form, set, { id: payment?.id });

  const isAdjustment = form.type === "adjustment";
  const amount = Number(form.amount) || 0;
  const after = round2(before - amount);

  function close() {
    draft.clear();
    onClose();
  }

  async function save(closeShipment: boolean) {
    if (!isDate(form.date)) return setError("Enter a date from the year 2000 or later.");
    if (!(amount > 0)) return setError("Enter an amount above 0.");
    if (isAdjustment && !form.note.trim()) return setError("Enter the reason for the adjustment in the note.");
    setBusy(true);
    setError(null);
    const row = {
      entry_type: form.type,
      payment_date: form.date,
      amount,
      method: form.method || null,
      reference: form.reference.trim() || null,
      note: form.note.trim() || null,
    };
    try {
      if (payment) {
        const saved = await rowsOf(supabase.from("trade_payments").update(row).eq("id", payment.id).eq("status", "posted").select("id"));
        if (saved.length === 0) throw new Error("The payment could not be changed. Someone may have voided it");
      } else {
        await rowsOf(supabase.from("trade_payments").insert({ ...row, shipment_id: s.id }).select("id"));
      }
    } catch (e) {
      setBusy(false);
      return setError(errorText(e, "The payment could not be saved"));
    }
    // From here on the payment is saved, so the dialog must close: saving again would record it twice.
    draft.clear();
    let problem: string | null = null;
    if (closeShipment) {
      try {
        const saved = await rowsOf(supabase.from("trade_shipments").update({ stage: "closed" }).eq("id", s.id).eq("status", "posted").select("id"));
        if (saved.length === 0) throw new Error("The shipment could not be changed");
      } catch (e) {
        problem = `The payment was saved, but the stage was not changed to Closed: ${errorText(e, "unknown problem")}`;
      }
    }
    clearShipments();
    const what = isAdjustment ? "Adjustment" : "Payment";
    await onSaved(`${what} ${payment ? "changed" : "recorded"}.${closeShipment && !problem ? " Stage changed to Closed." : ""}`, problem);
  }

  return (
    <Dialog title={`${payment ? "Edit" : "Record"} payment, ${s.shipment_no}`} onClose={close}>
      <DraftBanner draft={draft} />
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Type" hint={isAdjustment ? "Discount, bank charges, short payment or write off." : undefined}>
            <select className="field" value={form.type} onChange={(e) => set({ type: e.target.value as PaymentType })}>
              <option value="payment">{s.direction === "export" ? "Payment received" : "Payment made"}</option>
              <option value="adjustment">{paymentTypeLabel("adjustment")}</option>
            </select>
          </Field>
        </div>
        <Field label="Date">
          <input type="date" min="2000-01-01" className="field" value={form.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label={`Amount (${s.currency})`}>
          <input type="number" min="0" step="0.01" className="field" value={form.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />
        </Field>
        <Field label="Method">
          <select className="field" value={form.method} onChange={(e) => set({ method: e.target.value as PaymentMethod | "" })}>
            <option value="">Not given</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reference">
          <input
            className="field"
            placeholder="Transfer or cheque no"
            value={form.reference}
            onChange={(e) => set({ reference: e.target.value })}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field label={isAdjustment ? "Note (reason, required)" : "Note"}>
            <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
          </Field>
        </div>
      </div>
      <dl className="mt-4 space-y-1.5 rounded-xl border border-hairline bg-canvas px-4 py-3 text-[0.88rem]">
        {[
          { label: "Balance before", value: money(s.currency, before) },
          { label: "Balance after", value: money(s.currency, after) },
        ].map((r) => (
          <div key={r.label} className="flex justify-between gap-3">
            <dt className="text-ink-soft">{r.label}</dt>
            <dd className="font-medium tabular-nums text-ink">{r.value}</dd>
          </div>
        ))}
        {amount > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-soft">Payment status after</dt>
            <dd>
              <PaymentBadge info={{ balance: after, state: after <= 0 ? "paid" : "partial", daysLeft: null }} />
            </dd>
          </div>
        ) : null}
      </dl>
      {amount > Math.max(before, 0) ? (
        <p className="mt-3 text-[0.86rem] font-medium text-draft-ink">This is more than the balance of {money(s.currency, before)}. You can still save it.</p>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        {amount > 0 && after === 0 && s.stage !== "closed" && can("trade", "edit") ? (
          <Button disabled={busy} onClick={() => void save(true)}>
            Save and mark stage Closed
          </Button>
        ) : null}
        <Button variant="primary" disabled={busy} onClick={() => void save(false)}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </Dialog>
  );
}
