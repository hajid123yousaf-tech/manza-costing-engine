"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { clearCache } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { fmtAmt, num, round2, todayIso } from "@/lib/ledgers";
import { DOC_TYPES, amountOf, docModule, loadItemNames, loadStockItems, qtyText, type DocType, type NamedItem, type Stock } from "@/lib/inventory";
import { ItemOptions, ItemPicker } from "@/components/inventory/InventoryUI";
import { Button, ButtonLink, Card, ErrorNote, Field, PageHeader, SectionHeading, Spinner, cn } from "@/components/ui";

interface Line {
  key: number;
  item_id: string;
  quantity: string;
  rate: string;
}

const emptyLine = (key: number): Line => ({ key, item_id: "", quantity: "", rate: "" });

/**
 * A document must not stay posted without its lines: remove it, or void it where deleting is not allowed.
 * False when neither worked, which can happen for users who may only add.
 */
async function undoDocument(id: string): Promise<boolean> {
  const { data } = await supabase.from("inventory_documents").delete().eq("id", id).select("id");
  if (data?.length) return true;
  const { data: voided } = await supabase.from("inventory_documents").update({ status: "void", void_reason: "The lines could not be saved" }).eq("id", id).select("id");
  return !!voided?.length;
}

/** New gatepass (?type=gatepass) or utilization (?type=utilization). */
export default function NewInventoryDocumentPage() {
  const router = useRouter();
  const { can } = useAuth();
  /** Without stock access the form shows no stock, rates or amounts. */
  const showStock = can("inventory", "view");
  const canGatepass = can("inventory_gatepass", "add");
  const [type, setType] = useState<DocType | null>(null);
  const [items, setItems] = useState<(NamedItem & Partial<Stock>)[] | null>(null);
  const [form, setForm] = useState(() => ({
    doc_date: todayIso(),
    reference: "",
    vehicle_no: "",
    driver_name: "",
    destination: "",
    remarks: "",
  }));
  const [lines, setLines] = useState<Line[]>([emptyLine(1)]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
      const asked = new URLSearchParams(window.location.search).get("type");
      setType(asked === "utilization" || asked === "gatepass" ? asked : canGatepass ? "gatepass" : "utilization");
      try {
        setItems(showStock ? await loadStockItems() : await loadItemNames());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the items.");
      }
    })();
  }, [showStock, canGatepass]);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const patchLine = (key: number, patch: Partial<Line>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function pick(key: number, id: string) {
    const average = round2(items?.find((i) => i.id === id)?.averageRate ?? 0);
    patchLine(key, { item_id: id, rate: average > 0 ? String(average) : "" });
  }

  /** The same item can be on several lines, so compare their sum with the stock. */
  const usedOf = (itemId: string) => lines.reduce((s, l) => s + (l.item_id === itemId ? num(l.quantity) : 0), 0);

  async function save() {
    if (!type) return;
    if (!form.doc_date) return setError("Enter the date.");
    if (lines.length === 0) return setError("Add at least one line.");
    for (const [i, l] of lines.entries()) {
      if (!l.item_id) return setError(`Line ${i + 1}: choose an item from the list, or remove the line.`);
      if (!(Number(l.quantity) > 0)) return setError(`Line ${i + 1}: enter a quantity greater than zero.`);
      if (!(Number(l.rate) >= 0)) return setError(`Line ${i + 1}: the rate must be zero or more.`);
    }
    setBusy(true);
    setError(null);
    const reference = form.reference.trim() || null;
    const destination = form.destination.trim() || null;
    const { data, error: docErr } = await supabase
      .from("inventory_documents")
      .insert({
        doc_type: type,
        doc_date: form.doc_date,
        reference,
        vehicle_no: form.vehicle_no.trim() || null,
        driver_name: form.driver_name.trim() || null,
        destination,
        remarks: form.remarks.trim() || null,
      })
      .select("id")
      .single();
    if (docErr) {
      setBusy(false);
      setError(docErr.message);
      return;
    }
    const documentId = data.id as string;
    const now = Date.now();
    const { error: lineErr } = await supabase.from("inventory_entries").insert(
      lines.map((l, i) => ({
        item_id: l.item_id,
        entry_date: form.doc_date,
        direction: "out",
        reason: DOC_TYPES[type].reason,
        quantity: Number(l.quantity),
        rate: l.rate === "" ? null : Number(l.rate),
        party: destination,
        reference_no: reference,
        document_id: documentId,
        // Lines are listed by created_at; 1 ms steps keep them in the typed order.
        created_at: new Date(now + i).toISOString(),
      })),
    );
    clearCache("inventory_entries");
    if (lineErr) {
      const undone = await undoDocument(documentId);
      setBusy(false);
      setError(
        undone
          ? `Not saved: ${lineErr.message}`
          : `The items were not saved: ${lineErr.message}. An empty document was left in the list. Ask someone with full edit access to void it.`,
      );
      return;
    }
    router.replace(`/inventory/documents/${documentId}`);
  }

  const total = round2(lines.reduce((s, l) => s + amountOf(l.quantity, l.rate), 0));
  const label = type ? DOC_TYPES[type].label.toLowerCase() : "document";

  if (type && !can(docModule(type), "add")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">You do not have access to add a {label}.</p>
        <ButtonLink href="/inventory/documents">Back to documents</ButtonLink>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader title={`New ${label}`} description="The number is given automatically when you save.">
        <ButtonLink href="/inventory/documents" variant="ghost">
          Back to documents
        </ButtonLink>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}

      {!type || !items ? (
        error ? null : <Spinner label="Loading items…" />
      ) : (
        <>
          <Card className="mb-6 p-6">
            <SectionHeading title="Details" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Date">
                <input type="date" className="field" value={form.doc_date} onChange={(e) => set({ doc_date: e.target.value })} />
              </Field>
              <Field label="Reference" hint="Container number, lot or order">
                <input className="field" value={form.reference} onChange={(e) => set({ reference: e.target.value })} />
              </Field>
              <Field label="Destination">
                <input className="field" value={form.destination} onChange={(e) => set({ destination: e.target.value })} />
              </Field>
              <Field label="Vehicle number">
                <input className="field" value={form.vehicle_no} onChange={(e) => set({ vehicle_no: e.target.value })} />
              </Field>
              <Field label="Driver name">
                <input className="field" value={form.driver_name} onChange={(e) => set({ driver_name: e.target.value })} />
              </Field>
              <Field label="Remarks">
                <input className="field" value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} />
              </Field>
            </div>
          </Card>

          <Card className="mb-6 p-6">
            <SectionHeading title="Items" />
            <ItemOptions items={items} />
            <div className="overflow-x-auto">
              <table className={cn("w-full text-left text-[0.9rem]", showStock ? "min-w-[46rem]" : "min-w-[28rem]")}>
                <thead>
                  <tr className="border-b border-hairline text-[0.8rem] text-ink-soft">
                    <th className="px-2 py-2 font-medium">Item</th>
                    <th className="w-[9rem] px-2 py-2 text-right font-medium">Quantity</th>
                    {showStock ? (
                      <>
                        <th className="w-[9rem] px-2 py-2 text-right font-medium">Rate (PKR)</th>
                        <th className="w-[9rem] px-2 py-2 text-right font-medium">Amount</th>
                      </>
                    ) : null}
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const item = items.find((x) => x.id === l.item_id);
                    const over = item?.onHand !== undefined && usedOf(item.id) > item.onHand;
                    return (
                      <tr key={l.key} className="border-b border-hairline align-top">
                        <td className="px-2 py-2">
                          <ItemPicker items={items} onPick={(id) => pick(l.key, id)} label={`Line ${i + 1} item`} />
                          {item ? (
                            <p className={over ? "mt-1 text-[0.8rem] font-medium text-draft-ink" : "mt-1 text-[0.8rem] text-ink-soft"}>
                              {item.onHand === undefined ? `Unit: ${item.unit}` : `Stock on hand: ${qtyText(item.onHand)} ${item.unit}`}
                              {over ? ". The quantity is more than the stock." : ""}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.001"
                            className="field text-right tabular-nums"
                            value={l.quantity}
                            onChange={(e) => patchLine(l.key, { quantity: e.target.value })}
                            aria-label={`Line ${i + 1} quantity`}
                          />
                        </td>
                        {showStock ? (
                          <>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="field text-right tabular-nums"
                                value={l.rate}
                                onChange={(e) => patchLine(l.key, { rate: e.target.value })}
                                aria-label={`Line ${i + 1} rate`}
                              />
                            </td>
                            <td className="whitespace-nowrap px-2 py-4 text-right tabular-nums text-ink">{fmtAmt(amountOf(l.quantity, l.rate))}</td>
                          </>
                        ) : null}
                        <td className="px-2 py-2 text-right">
                          <Button
                            variant="ghost"
                            className="px-2.5 text-danger-ink"
                            onClick={() => setLines((list) => list.filter((x) => x.key !== l.key))}
                          >
                            <X size={15} /> Remove
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <Button onClick={() => setLines((list) => [...list, emptyLine(Math.max(0, ...list.map((l) => l.key)) + 1)])}>
                <Plus size={16} /> Add line
              </Button>
              {showStock ? <p className="text-[1.05rem] font-bold text-ink">Total: PKR {fmtAmt(total)}</p> : null}
            </div>
          </Card>

          <div className="flex justify-end">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : `Save ${label}`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
