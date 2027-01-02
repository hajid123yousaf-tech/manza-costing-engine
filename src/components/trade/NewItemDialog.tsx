"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { CATEGORIES, SUB_TYPES, categoryLabel, clearInventoryCaches, type Category, type NamedItem } from "@/lib/inventory";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Dialog } from "@/components/inventory/InventoryUI";
import { Button, ErrorNote, Field } from "@/components/ui";

/** Adds an inventory item from the shipment form. Needs edit on inventory. */
export function NewItemDialog({ onSaved, onClose }: { onSaved: (item: NamedItem) => void; onClose: () => void }) {
  const [form, setForm] = useState({ name: "", category: CATEGORIES[0].value as Category, sub_type: "", unit: "kg" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const draft = useFormDraft("shipment-item", form, setForm);

  function close() {
    draft.clear();
    onClose();
  }
  const types = SUB_TYPES[form.category];

  async function save() {
    const name = form.name.trim();
    const unit = form.unit.trim();
    if (!name) return setError("Enter the item name.");
    if (!unit) return setError("Enter the unit.");
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("inventory_items")
      .insert({ name, unit, category: form.category, sub_type: form.sub_type || null, opening_qty: 0, opening_rate: 0 })
      .select("id, name, unit, category, sub_type")
      .single();
    clearInventoryCaches();
    if (!err) {
      draft.clear();
      return onSaved(data as NamedItem);
    }
    setBusy(false);
    setError(err.code === "23505" ? `"${name}" already exists in ${categoryLabel(form.category)}.` : err.message);
  }

  return (
    <Dialog title="New inventory item" onClose={close}>
      <DraftBanner draft={draft} />
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Name">
            <input className="field" value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
          </Field>
        </div>
        <Field label="Category">
          <select className="field" value={form.category} onChange={(e) => set({ category: e.target.value as Category, sub_type: "" })}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <select className="field" value={form.sub_type} disabled={types.length === 0} onChange={(e) => set({ sub_type: e.target.value })}>
            <option value="">None</option>
            {types.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Unit" hint="e.g. kg, meter, pcs">
          <input className="field" value={form.unit} onChange={(e) => set({ unit: e.target.value })} />
        </Field>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Add item"}
        </Button>
      </div>
    </Dialog>
  );
}
