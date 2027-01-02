"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { fmtAmt } from "@/lib/ledgers";
import {
  amountOf,
  categoryLabel,
  clearInventoryCaches,
  loadItems,
  type Direction,
  type DocType,
  type InventoryItem,
  type RecordStamps,
  type VoidStamps,
} from "@/lib/inventory";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Dialog, HistoryDialog, ManagedNote, SearchSelect, VoidDialog, itemOption } from "@/components/inventory/InventoryUI";
import { Button, ErrorNote, Field, Spinner } from "@/components/ui";

/** A stock entry as the entries list and the item ledger show it. */
export interface EntryRow extends RecordStamps, VoidStamps {
  id: string;
  item_id: string;
  entry_date: string;
  direction: Direction;
  reason: string | null;
  quantity: number;
  rate: number | null;
  party: string | null;
  reference_no: string | null;
  note: string | null;
  document_id: string | null;
  /** Set when an import or export shipment posted it. Its number is then the reference. */
  shipment_id: string | null;
  inventory_documents: { doc_no: string; doc_type: DocType } | null;
}

export const ENTRY_COLUMNS =
  "id, item_id, entry_date, direction, reason, quantity, rate, party, reference_no, note, status, void_reason, voided_by_email, voided_at, " +
  "created_at, updated_at, created_by_email, updated_by_email, document_id, shipment_id, inventory_documents(doc_no, doc_type)";

/** Changes one manual entry. Returns an error message, or null when it was saved. */
async function changeEntry(id: string, patch: Record<string, unknown>): Promise<string | null> {
  try {
    const saved = await rowsOf(
      supabase
        .from("inventory_entries")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", id)
        .is("document_id", null)
        .is("shipment_id", null)
        .select("id"),
    );
    return saved.length ? null : "The entry could not be changed.";
  } catch (e) {
    return e instanceof Error ? e.message : "The entry could not be changed.";
  } finally {
    clearInventoryCaches();
  }
}

/**
 * Edit, Void, Restore and History for one entry. Lines of a document are changed
 * on the document, and entries of a shipment on the shipment, so they only get History.
 */
export function EntryActions({ entry, itemName, onDone }: { entry: EntryRow; itemName: string; onDone: (message: string) => void }) {
  const { can } = useAuth();
  const [open, setOpen] = useState<"edit" | "void" | "history" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => setOpen(null);
  const canEdit = !entry.document_id && !entry.shipment_id && can("inventory", "edit");
  const small = "px-2.5 py-1 text-[0.84rem]";

  async function restore() {
    setBusy(true);
    const err = await changeEntry(entry.id, { status: "posted", void_reason: null });
    setBusy(false);
    setError(err);
    if (!err) onDone("Entry restored.");
  }

  return (
    <div className="flex items-center justify-end">
      {entry.shipment_id ? (
        <span className="w-[11rem] whitespace-normal leading-snug">
          <ManagedNote id={entry.shipment_id} no={entry.reference_no} status={entry.status} />
        </span>
      ) : null}
      {canEdit && entry.status === "posted" ? (
        <>
          <Button variant="ghost" className={small} onClick={() => setOpen("edit")}>
            Edit
          </Button>
          <Button variant="ghost" className={`${small} text-danger-ink`} onClick={() => setOpen("void")}>
            Void
          </Button>
        </>
      ) : null}
      {canEdit && entry.status === "void" ? (
        <Button variant="ghost" className={small} disabled={busy} onClick={() => void restore()}>
          {busy ? "Restoring…" : "Restore"}
        </Button>
      ) : null}
      <Button variant="ghost" className={small} onClick={() => setOpen("history")}>
        History
      </Button>

      {error ? (
        <Dialog title="Not restored" onClose={() => setError(null)}>
          <ErrorNote message={error} />
        </Dialog>
      ) : null}
      {open === "edit" ? (
        <EditEntryDialog
          entry={entry}
          onClose={close}
          onSaved={() => {
            close();
            onDone("Entry saved.");
          }}
        />
      ) : null}
      {open === "void" ? (
        <VoidDialog
          title="Void entry"
          text={`Void this entry of ${itemName}? It will no longer count in the stock.`}
          onClose={close}
          onVoid={async (reason) => {
            const err = await changeEntry(entry.id, { status: "void", void_reason: reason });
            if (!err) {
              close();
              onDone("Entry voided.");
            }
            return err;
          }}
        />
      ) : null}
      {open === "history" ? <HistoryDialog table="inventory_entries" id={entry.id} title={itemName} onClose={close} /> : null}
    </div>
  );
}

function EditEntryDialog({ entry, onClose, onSaved }: { entry: EntryRow; onClose: () => void; onSaved: () => void }) {
  const [items, setItems] = useState<InventoryItem[] | null>(null);
  const [form, setForm] = useState({
    item_id: entry.item_id,
    entry_date: entry.entry_date,
    quantity: String(entry.quantity),
    rate: entry.rate === null ? "" : String(entry.rate),
    party: entry.party ?? "",
    reference_no: entry.reference_no ?? "",
    note: entry.note ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const draft = useFormDraft("stock-entry", form, setForm, { id: entry.id });

  function close() {
    draft.clear();
    onClose();
  }

  useEffect(() => {
    void (async () => {
      try {
        // An inactive item can be kept but not chosen anew.
        setItems((await loadItems()).filter((i) => i.is_active || i.id === entry.item_id));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the items.");
      }
    })();
  }, [entry.item_id]);

  async function save() {
    if (!form.entry_date) return setError("Enter the date.");
    if (!(Number(form.quantity) > 0)) return setError("Enter a quantity greater than zero.");
    if (!(Number(form.rate) >= 0)) return setError("The rate must be zero or more.");
    setBusy(true);
    setError(null);
    const err = await changeEntry(entry.id, {
      item_id: form.item_id,
      entry_date: form.entry_date,
      quantity: Number(form.quantity),
      rate: form.rate === "" ? null : Number(form.rate),
      party: form.party.trim() || null,
      reference_no: form.reference_no.trim() || null,
      note: form.note.trim() || null,
    });
    setBusy(false);
    if (err) return setError(err);
    draft.clear();
    onSaved();
  }

  const item = items?.find((i) => i.id === form.item_id);
  return (
    <Dialog title={`Edit ${entry.direction === "in" ? "Stock In" : "Stock Out"}`} onClose={close}>
      {error ? <ErrorNote message={error} /> : null}
      {!items ? (
        error ? null : <Spinner label="Loading items…" />
      ) : (
        <>
          <DraftBanner draft={draft} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Item" hint={item ? categoryLabel(item.category) : undefined}>
                <SearchSelect options={items.map(itemOption)} value={form.item_id} onChange={(item_id) => set({ item_id })} label="Item" />
              </Field>
            </div>
            <Field label="Date">
              <input type="date" className="field" value={form.entry_date} onChange={(e) => set({ entry_date: e.target.value })} />
            </Field>
            <Field label={`Quantity${item ? ` (${item.unit})` : ""}`}>
              <input type="number" min="0" step="0.001" className="field" value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} />
            </Field>
            <Field label="Rate (PKR)" hint={`Amount: ${fmtAmt(amountOf(form.quantity, form.rate))}`}>
              <input type="number" min="0" step="0.01" className="field" value={form.rate} onChange={(e) => set({ rate: e.target.value })} />
            </Field>
            <Field label="Party">
              <input className="field" value={form.party} onChange={(e) => set({ party: e.target.value })} />
            </Field>
            <Field label="Reference number">
              <input className="field" value={form.reference_no} onChange={(e) => set({ reference_no: e.target.value })} />
            </Field>
            <Field label="Note">
              <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
            </Field>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
