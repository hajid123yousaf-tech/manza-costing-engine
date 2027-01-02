"use client";

import { useState } from "react";
import { rowsOf } from "@/lib/dataCache";
import { dateLabel } from "@/lib/ledgers";
import { supabase } from "@/lib/supabase";
import { addDays, clearShipments, errorText, isDate, type Shipment } from "@/lib/trade";
import { Dialog } from "@/components/inventory/InventoryUI";
import { Button, ErrorNote, Field } from "@/components/ui";

/** Sets a later due date by hand. The payment terms text stays as it is. */
export function ExtendDueDateDialog({
  shipment: s,
  dueDate,
  onSaved,
  onClose,
}: {
  shipment: Shipment;
  /** The current due date. */
  dueDate: string;
  onSaved: (message: string) => Promise<void>;
  onClose: () => void;
}) {
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!isDate(date) || date <= dueDate) return setError(`Enter a date later than ${dateLabel(dueDate)}.`);
    if (!reason.trim()) return setError("Enter the reason.");
    setBusy(true);
    setError(null);
    try {
      // The remarks as they are now, so a change somebody else just made is not lost.
      const [now] = await rowsOf<{ remarks: string | null }>(
        supabase.from("trade_shipments").select("remarks").eq("id", s.id).eq("status", "posted"),
      );
      if (!now) throw new Error("The shipment could not be changed. Someone may have voided it");
      const line = `Due date extended to ${dateLabel(date)}: ${reason.trim()}`;
      const saved = await rowsOf(
        supabase
          .from("trade_shipments")
          .update({ due_basis: "none", due_date: date, remarks: [now.remarks, line].filter(Boolean).join("\n") })
          .eq("id", s.id)
          .eq("status", "posted")
          .select("id"),
      );
      if (saved.length === 0) throw new Error("The due date was not changed");
    } catch (e) {
      setBusy(false);
      return setError(errorText(e, "The due date was not changed"));
    }
    clearShipments();
    await onSaved(`Due date extended to ${dateLabel(date)}.`);
  }

  return (
    <Dialog title="Extend due date" onClose={onClose}>
      {error ? <ErrorNote message={error} /> : null}
      <p className="mb-3 text-[0.9rem] text-ink">The current due date is {dateLabel(dueDate)}.</p>
      <div className="space-y-4">
        <Field label="New due date">
          <input type="date" min={addDays(dueDate, 1)} className="field" value={date} onChange={(e) => setDate(e.target.value)} autoFocus />
        </Field>
        <Field label="Reason">
          <input className="field" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Extend due date"}
        </Button>
      </div>
    </Dialog>
  );
}
