"use client";

import { useCallback, useEffect, useState } from "react";
import { clearCache } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { fmtAmt, num, todayIso } from "@/lib/ledgers";
import { REASONS, amountOf, loadStockItems, qtyText, type Direction, type StockItem } from "@/lib/inventory";
import { ItemOptions, ItemPicker } from "@/components/inventory/InventoryUI";
import { Button, ButtonLink, Card, ErrorNote, Field, PageHeader, Spinner, SuccessNote } from "@/components/ui";

const blank = (direction: Direction) => ({
  item_id: "",
  entry_date: todayIso(),
  quantity: "",
  rate: "",
  reason: REASONS[direction][0],
  party: "",
  reference_no: "",
  note: "",
});

/** Stock In (?direction=in) and Stock Out (?direction=out). */
export default function StockEntryPage() {
  const [direction, setDirection] = useState<Direction | null>(null);
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [form, setForm] = useState(() => blank("in"));
  /** Changes after each save, to empty the item search box. */
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await loadStockItems());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the items.");
    }
  }, []);

  useEffect(() => {
    void (async () => {
      // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
      const d: Direction = new URLSearchParams(window.location.search).get("direction") === "out" ? "out" : "in";
      setDirection(d);
      setForm(blank(d));
      await load();
    })();
  }, [load]);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const item = items?.find((i) => i.id === form.item_id) ?? null;
  const isOut = direction === "out";
  const overStock = isOut && !!item && num(form.quantity) > item.onHand;

  function pick(id: string) {
    const picked = items?.find((i) => i.id === id);
    set({ item_id: id, ...(isOut ? {} : { rate: picked?.lastRate != null ? String(picked.lastRate) : "" }) });
  }

  async function save() {
    if (!direction) return;
    setNotice(null);
    if (!item) return setError("Choose an item from the list.");
    if (!form.entry_date) return setError("Enter the date.");
    if (!(Number(form.quantity) > 0)) return setError("Enter a quantity greater than zero.");
    if (!(Number(form.rate) >= 0)) return setError("The rate must be zero or more.");
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from("inventory_entries").insert({
      item_id: item.id,
      entry_date: form.entry_date,
      direction,
      reason: form.reason,
      quantity: Number(form.quantity),
      rate: form.rate === "" ? null : Number(form.rate),
      party: form.party.trim() || null,
      reference_no: form.reference_no.trim() || null,
      note: form.note.trim() || null,
    });
    clearCache("inventory_entries");
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice(`${isOut ? "Stock Out" : "Stock In"} saved: ${item.name}, ${qtyText(Number(form.quantity))} ${item.unit}.`);
    setForm({ ...blank(direction), entry_date: form.entry_date });
    setFormKey((k) => k + 1);
    await load();
  }

  return (
    <div>
      <PageHeader title={!direction ? "Stock entry" : isOut ? "Stock Out" : "Stock In"}>
        <ButtonLink href="/inventory" variant="ghost">
          Back to inventory
        </ButtonLink>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      {!direction || !items ? (
        error ? null : <Spinner label="Loading items…" />
      ) : (
        <Card className="p-6">
          <ItemOptions items={items} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="sm:col-span-2">
              <Field label="Item" hint={item ? `Current stock: ${qtyText(item.onHand)} ${item.unit} · Average rate ${fmtAmt(item.averageRate)}` : undefined}>
                <ItemPicker key={formKey} items={items} onPick={pick} label="Item" />
              </Field>
            </div>
            <Field label="Date">
              <input type="date" className="field" value={form.entry_date} onChange={(e) => set({ entry_date: e.target.value })} />
            </Field>
            <Field label={`Quantity${item ? ` (${item.unit})` : ""}`}>
              <input type="number" min="0" step="0.001" className="field" value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} />
            </Field>
            <Field label="Rate (PKR)">
              <input type="number" min="0" step="0.01" className="field" value={form.rate} onChange={(e) => set({ rate: e.target.value })} />
            </Field>
            <Field label="Amount (PKR)">
              <input className="field" value={fmtAmt(amountOf(form.quantity, form.rate))} disabled />
            </Field>
            <Field label="Reason">
              <select className="field" value={form.reason} onChange={(e) => set({ reason: e.target.value })}>
                {REASONS[direction].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Party">
              <input className="field" value={form.party} onChange={(e) => set({ party: e.target.value })} />
            </Field>
            <Field label="Reference number">
              <input className="field" value={form.reference_no} onChange={(e) => set({ reference_no: e.target.value })} />
            </Field>
            <div className="sm:col-span-2 lg:col-span-3">
              <Field label="Note">
                <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
              </Field>
            </div>
          </div>
          {overStock ? (
            <p className="mt-4 rounded-xl bg-draft-bg px-4 py-3 text-[0.88rem] text-draft-ink">
              This is more than the stock on hand ({qtyText(item.onHand)} {item.unit}). You can still save it.
            </p>
          ) : null}
          <div className="mt-5 flex justify-end">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : isOut ? "Save Stock Out" : "Save Stock In"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
