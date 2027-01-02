"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { fmtAmt, num, round2, todayIso } from "@/lib/ledgers";
import {
  CATEGORIES,
  DOC_KINDS,
  amountOf,
  clearInventoryCaches,
  loadGateSuppliers,
  loadItemNames,
  loadStockItems,
  qtyText,
  roundQty,
  subTypeLabel,
  typesFor,
  type Category,
  type DocKind,
  type GateSupplier,
  type InventoryDocumentLine,
  type LoadedDocument,
  type NamedItem,
  type Stock,
} from "@/lib/inventory";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { SearchSelect, VoidDialog, itemOption } from "@/components/inventory/InventoryUI";
import { Button, Card, ErrorNote, Field, Pill, SectionHeading, Spinner, cn } from "@/components/ui";

type FormItem = NamedItem & Partial<Stock>;

interface Line {
  key: number;
  /** The saved entry; missing for a line that is not saved yet. */
  saved?: InventoryDocumentLine;
  category: Category;
  /** Only narrows the item list. */
  type: string;
  item_id: string;
  quantity: string;
  rate: string;
  note: string;
}

type LineProblems = { item?: string; quantity?: string; rate?: string };

/** The "Other (type name)" choice of the supplier dropdown. */
const OTHER = "other";

const orNull = (text: string) => text.trim() || null;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "The document could not be saved").replace(/\.?$/, ".");

const emptyLine = (key: number, like?: Line): Line => ({
  key,
  category: like?.category ?? CATEGORIES[0].value,
  type: like?.type ?? "",
  item_id: "",
  quantity: "",
  rate: "",
  note: "",
});

function savedLine(l: InventoryDocumentLine, key: number): Line {
  return {
    key,
    saved: l,
    category: l.inventory_items.category,
    type: "",
    item_id: l.item_id,
    quantity: String(l.quantity),
    rate: l.rate == null ? "" : String(l.rate),
    note: l.note ?? "",
  };
}

/** A document must not stay posted without its lines. Users who may only add cannot void it. */
async function voidFailedDocument(id: string): Promise<boolean> {
  const { data } = await supabase
    .from("inventory_documents")
    .update({ status: "void", void_reason: "Save failed", updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("id");
  return !!data?.length;
}

/** Creates a document, or edits `existing`. */
export function DocumentForm({
  kind,
  existing,
  onSaved,
  onPartlySaved,
  onCancel,
}: {
  kind: DocKind;
  existing?: LoadedDocument;
  /** `changed` is false when an edit was saved without any change. */
  onSaved: (id: string, changed: boolean) => void;
  /** An edit failed after some of it was saved: load the document again before going on. */
  onPartlySaved?: (message: string) => void;
  onCancel: () => void;
}) {
  const { can } = useAuth();
  /** Without stock access the form shows no stock, rates or amounts. */
  const showStock = can("inventory", "view");
  const info = DOC_KINDS[kind];
  const isGate = info.type === "gatepass";
  const doc = existing?.doc;

  const [items, setItems] = useState<FormItem[] | null>(null);
  const [suppliers, setSuppliers] = useState<GateSupplier[]>([]);
  const [form, setForm] = useState(() => ({
    doc_date: doc?.doc_date ?? todayIso(),
    supplier: doc?.supplier_id ?? (isGate && doc?.destination ? OTHER : ""),
    /** The typed supplier name on a gate pass, "Used for" on a utilization. */
    destination: doc?.destination ?? "",
    vehicle_no: doc?.vehicle_no ?? "",
    driver_name: doc?.driver_name ?? "",
    reference: doc?.reference ?? "",
    remarks: doc?.remarks ?? "",
  }));
  const [lines, setLines] = useState<Line[]>(() =>
    existing ? existing.lines.filter((l) => l.status === "posted").map((l, i) => savedLine(l, i + 1)) : [emptyLine(1)],
  );
  /** Saved lines taken off the document. They are voided when it is saved. */
  const [removed, setRemoved] = useState<{ id: string; reason: string }[]>([]);
  const [removing, setRemoving] = useState<Line | null>(null);
  const [nextKey, setNextKey] = useState(() => (existing?.lines.length ?? 0) + 2);
  /** The line just added: its item field takes the focus. */
  const [focusKey, setFocusKey] = useState<number | null>(null);
  /** Problems show after the first try to save. */
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const used = (existing?.lines ?? []).filter((l) => l.status === "posted").map((l) => l.inventory_items);
        const [list, names] = await Promise.all([
          showStock
            ? loadStockItems(true).then((all): FormItem[] => all.filter((i) => i.is_active || used.some((u) => u.id === i.id)))
            : loadItemNames().then((all): FormItem[] => [...all, ...used.filter((u, n) => !all.some((i) => i.id === u.id) && used.findIndex((x) => x.id === u.id) === n)]),
          loadGateSuppliers(),
        ]);
        setItems(list);
        // A supplier that is no longer active stays on the document it is on.
        const { supplier_id, supplier_name } = existing?.doc ?? {};
        setSuppliers(supplier_id && !names.some((s) => s.id === supplier_id) ? [...names, { id: supplier_id, name: supplier_name ?? "-" }] : names);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the items.");
      }
    })();
  }, [showStock, existing]);

  const draft = useFormDraft(
    `document-${kind}`,
    { form, lines, removed },
    (v) => {
      setForm(v.form);
      setLines(v.lines);
      setRemoved(v.removed);
      setNextKey((n) => Math.max(n, ...v.lines.map((l) => l.key + 1)));
    },
    { id: doc?.id, active: !!items },
  );
  function finish(id: string, changed: boolean) {
    draft.clear();
    onSaved(id, changed);
  }

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const patchLine = (key: number, patch: Partial<Line>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const itemById = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items]);
  const supplierOptions = useMemo(
    () => [
      ...(isGate ? [{ id: OTHER, label: "Other (type name)" }] : [{ id: "", label: "No supplier" }]),
      ...suppliers.map((s) => ({ id: s.id, label: s.name })),
    ],
    [suppliers, isGate],
  );

  function addLine() {
    setLines((list) => [...list, emptyLine(nextKey, list[list.length - 1])]);
    setFocusKey(nextKey);
    setNextKey(nextKey + 1);
  }

  function pick(line: Line, id: string) {
    if (id === line.item_id) return;
    // Goods going out are suggested at the average rate. Goods coming in have their own rate.
    const average = info.direction === "out" ? round2(itemById.get(id)?.averageRate ?? 0) : 0;
    patchLine(line.key, { item_id: id, rate: average > 0 ? String(average) : "" });
  }

  function remove(line: Line) {
    if (line.saved) setRemoving(line);
    else setLines((list) => list.filter((l) => l.key !== line.key));
  }

  /** What this document already took out is part of the stock it may use. */
  function availableOf(item: FormItem): number | undefined {
    if (item.onHand === undefined) return undefined;
    const taken = (existing?.lines ?? []).reduce((s, l) => s + (l.status === "posted" && l.item_id === item.id ? num(l.quantity) : 0), 0);
    return roundQty(item.onHand + taken);
  }
  /** The same item can be on several lines, so compare their sum with the stock. */
  const usedOf = (itemId: string) => roundQty(lines.reduce((s, l) => s + (l.item_id === itemId ? num(l.quantity) : 0), 0));

  const dateProblem = form.doc_date ? undefined : "Enter the date.";
  const nameProblem = form.supplier === OTHER && !form.destination.trim() ? "Type the name." : undefined;
  const problemsOf = (l: Line): LineProblems => ({
    item: l.item_id ? undefined : "Choose an item.",
    quantity: Number(l.quantity) > 0 ? undefined : "Enter a quantity above 0.",
    rate: Number(l.rate) >= 0 ? undefined : "Must be zero or more.",
  });
  const invalid =
    !!dateProblem || !!nameProblem || lines.length === 0 || lines.some((l) => Object.values(problemsOf(l)).some(Boolean));

  function header() {
    const typed = orNull(form.destination);
    return {
      doc_date: form.doc_date,
      supplier_id: form.supplier && form.supplier !== OTHER ? form.supplier : null,
      destination: !isGate || form.supplier === OTHER ? typed : null,
      vehicle_no: orNull(form.vehicle_no),
      driver_name: orNull(form.driver_name),
      reference: orNull(form.reference),
      remarks: orNull(form.remarks),
    };
  }

  /** The values every line copies from the header. */
  function shared(h: ReturnType<typeof header>) {
    const supplierName = suppliers.find((s) => s.id === h.supplier_id)?.name ?? null;
    return { entry_date: h.doc_date, party: h.destination ?? supplierName, reference_no: h.reference };
  }

  const rateOf = (l: Line) => (l.rate === "" ? null : Number(l.rate));

  const newRows = (documentId: string, list: Line[], common: ReturnType<typeof shared>) => {
    const now = Date.now();
    return list.map((l, i) => ({
      ...common,
      document_id: documentId,
      direction: info.direction,
      reason: kind,
      item_id: l.item_id,
      quantity: Number(l.quantity),
      rate: rateOf(l),
      note: orNull(l.note),
      // Lines are listed by created_at; 1 ms steps keep them in the typed order.
      created_at: new Date(now + i).toISOString(),
    }));
  };

  async function create() {
    const h = header();
    const { data, error: docErr } = await supabase
      .from("inventory_documents")
      .insert({ ...h, doc_type: info.type, direction: info.direction })
      .select("id")
      .single();
    if (docErr) return setError(docErr.message);
    const id = data.id as string;
    const { error: lineErr } = await supabase.from("inventory_entries").insert(newRows(id, lines, shared(h)));
    if (!lineErr) return finish(id, true);
    setError(
      (await voidFailedDocument(id))
        ? `Not saved: ${lineErr.message}. The empty document was voided.`
        : `The items were not saved: ${lineErr.message}. An empty document was left in the list. Ask someone with full edit access to void it.`,
    );
  }

  /** The fields of a saved line that are different now. */
  function lineChanges(l: Line, saved: InventoryDocumentLine, common: ReturnType<typeof shared>) {
    const now: Record<string, unknown> = { ...common, item_id: l.item_id, quantity: Number(l.quantity), note: orNull(l.note) };
    const before: Record<string, unknown> = {
      entry_date: saved.entry_date,
      party: saved.party,
      reference_no: saved.reference_no,
      item_id: saved.item_id,
      quantity: num(saved.quantity),
      note: saved.note,
    };
    if (showStock) {
      now.rate = rateOf(l);
      before.rate = saved.rate == null ? null : num(saved.rate);
    }
    const patch = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== before[k]));
    // The hidden rate belongs to the old item, so it must not stay on a new one.
    if (!showStock && "item_id" in patch) patch.rate = null;
    return patch;
  }

  async function edit({ doc: old }: LoadedDocument) {
    const h = header();
    const common = shared(h);
    const headerChanged = Object.entries(h).some(([k, v]) => v !== old[k as keyof typeof h]);
    const added = lines.filter((l) => !l.saved);
    const changed = lines.flatMap((l) => {
      const patch = l.saved ? lineChanges(l, l.saved, common) : {};
      return l.saved && Object.keys(patch).length > 0 ? [{ id: l.saved.id, patch }] : [];
    });
    if (!headerChanged && added.length + changed.length + removed.length === 0) return finish(old.id, false);

    const updated_at = new Date().toISOString();
    try {
      // Also marks the document as edited when only its lines changed.
      const saved = await rowsOf(
        supabase
          .from("inventory_documents")
          .update({ ...(headerChanged ? h : {}), updated_at })
          .eq("id", old.id)
          .eq("status", "posted")
          .select("id"),
      );
      if (saved.length === 0) return setError("The document could not be changed. Someone may have voided it.");
    } catch (e) {
      return setError(messageOf(e));
    }

    const changeLine = async (id: string, patch: Record<string, unknown>) => {
      const saved = await rowsOf(supabase.from("inventory_entries").update({ ...patch, updated_at }).eq("id", id).select("id"));
      if (saved.length === 0) throw new Error("A line could not be changed.");
    };
    const results = await Promise.allSettled([
      ...(added.length > 0 ? [rowsOf(supabase.from("inventory_entries").insert(newRows(old.id, added, common)).select("id"))] : []),
      ...changed.map((c) => changeLine(c.id, c.patch)),
      ...removed.map((r) => changeLine(r.id, { status: "void", void_reason: r.reason })),
    ]);
    const failed = results.find((r) => r.status === "rejected");
    if (!failed) return finish(old.id, true);
    draft.clear();
    onPartlySaved?.(`Not everything was saved: ${messageOf(failed.reason)} The form now shows what is saved. Check it and save again.`);
  }

  async function save() {
    setTried(true);
    setError(null);
    if (invalid) return;
    setBusy(true);
    try {
      await (existing ? edit(existing) : create());
    } catch (e) {
      setError(messageOf(e));
    } finally {
      clearInventoryCaches();
      setBusy(false);
    }
  }

  if (!items) return error ? <ErrorNote message={error} /> : <Spinner label="Loading items…" />;

  const total = round2(lines.reduce((s, l) => s + amountOf(l.quantity, l.rate), 0));
  return (
    <>
      <DraftBanner draft={draft} />
      <Card className="mb-6 p-6">
        <SectionHeading title="Header" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Date">
            <input type="date" className="field" value={form.doc_date} onChange={(e) => set({ doc_date: e.target.value })} />
            <Problem text={tried ? dateProblem : undefined} />
          </Field>
          <Field label={isGate ? info.supplierLabel : "Supplier (optional)"}>
            <SearchSelect
              options={supplierOptions}
              value={form.supplier}
              onChange={(supplier) => set({ supplier })}
              label={info.supplierLabel}
              placeholder="Type to search suppliers"
            />
          </Field>
          {!isGate || form.supplier === OTHER ? (
            <Field label={isGate ? "Name" : "Used for"}>
              <input className="field" value={form.destination} onChange={(e) => set({ destination: e.target.value })} />
              <Problem text={tried ? nameProblem : undefined} />
            </Field>
          ) : null}
          <Field label="Vehicle no">
            <input className="field" value={form.vehicle_no} onChange={(e) => set({ vehicle_no: e.target.value })} />
          </Field>
          <Field label="Driver name">
            <input className="field" value={form.driver_name} onChange={(e) => set({ driver_name: e.target.value })} />
          </Field>
          <Field label="Reference" hint="Their challan or bill no">
            <input className="field" value={form.reference} onChange={(e) => set({ reference: e.target.value })} />
          </Field>
          <Field label="Remarks">
            <input className="field" value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card className="mb-6 p-6">
        <SectionHeading title="Lines" />
        <div className="space-y-4">
          {lines.map((l, i) => {
            const item = itemById.get(l.item_id);
            const type = item ? subTypeLabel(item) : null;
            const problems = tried ? problemsOf(l) : {};
            const types = typesFor(l.category, items);
            const fabric = l.category === "fabric";
            const available = item && info.direction === "out" ? availableOf(item) : undefined;
            const over = available !== undefined && usedOf(l.item_id) > available;
            const options = items.filter((x) => x.category === l.category && (!l.type || x.sub_type === l.type || x.id === l.item_id)).map(itemOption);
            return (
              <div key={l.key} className="rounded-2xl border border-hairline p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="text-[0.9rem] font-semibold text-ink">Line {i + 1}</p>
                  <Button variant="ghost" className="px-2.5 py-1 text-[0.84rem] text-danger-ink" onClick={() => remove(l)}>
                    <X size={15} /> Remove
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-12">
                  <div className="col-span-2 sm:col-span-4">
                    <Field label="Category">
                      <select
                        className="field"
                        value={l.category}
                        onChange={(e) => patchLine(l.key, { category: e.target.value as Category, type: "", item_id: "", rate: "" })}
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <Field label={fabric ? "Fabric type" : "Type"}>
                      <select
                        className={cn("field", fabric && "border-ink! bg-lime! font-semibold")}
                        value={l.type}
                        disabled={types.length === 0}
                        onChange={(e) => {
                          const next = e.target.value;
                          // A chosen item of another type no longer fits the list.
                          patchLine(l.key, { type: next, ...(next && item && item.sub_type !== next ? { item_id: "", rate: "" } : {}) });
                        }}
                      >
                        <option value="">All types</option>
                        {types.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <div className="col-span-2 sm:col-span-5">
                    <Field label="Item">
                      <SearchSelect
                        options={options}
                        value={l.item_id}
                        onChange={(id) => pick(l, id)}
                        label={`Line ${i + 1} item`}
                        placeholder="Type to search items"
                        autoFocus={l.key === focusKey}
                      />
                      <Problem text={problems.item} />
                    </Field>
                    {item ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[0.8rem]">
                        {type ? <Pill tone={fabric ? "dark" : "neutral"}>{type}</Pill> : null}
                        {available !== undefined ? (
                          <span className={over ? "font-medium text-draft-ink" : "text-ink-soft"}>
                            {existing ? "Stock without this document" : "Stock on hand"}: {qtyText(available)} {item.unit}
                            {over ? ". The quantity is more than the stock." : ""}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <div className={showStock ? "sm:col-span-3" : "sm:col-span-4"}>
                    <Field label="Quantity">
                      <input
                        type="number"
                        min="0"
                        step="0.001"
                        className="field text-right tabular-nums"
                        value={l.quantity}
                        onChange={(e) => patchLine(l.key, { quantity: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter" || i !== lines.length - 1) return;
                          e.preventDefault();
                          addLine();
                        }}
                        aria-label={`Line ${i + 1} quantity`}
                      />
                      <Problem text={problems.quantity} />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Unit">
                      <input className="field bg-canvas!" value={item?.unit ?? ""} readOnly tabIndex={-1} aria-label={`Line ${i + 1} unit`} />
                    </Field>
                  </div>
                  {showStock ? (
                    <div className="col-span-2 sm:col-span-3">
                      <Field label="Rate (PKR, optional)">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="field text-right tabular-nums"
                          value={l.rate}
                          onChange={(e) => patchLine(l.key, { rate: e.target.value })}
                          aria-label={`Line ${i + 1} rate`}
                        />
                        <Problem text={problems.rate} />
                      </Field>
                    </div>
                  ) : null}
                  <div className={cn("col-span-2", showStock ? "sm:col-span-4" : "sm:col-span-6")}>
                    <Field label="Note">
                      <input className="field" value={l.note} onChange={(e) => patchLine(l.key, { note: e.target.value })} aria-label={`Line ${i + 1} note`} />
                    </Field>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {tried && lines.length === 0 ? <Problem text="Add at least one line." /> : null}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Button onClick={addLine}>
            <Plus size={16} /> Add line
          </Button>
          {showStock ? <p className="text-[1.05rem] font-bold text-ink">Total: PKR {fmtAmt(total)}</p> : null}
        </div>
      </Card>

      {tried && invalid ? <ErrorNote message="Not saved yet. Correct the fields marked above." /> : null}
      {error ? <ErrorNote message={error} /> : null}
      <div className="flex justify-end gap-2">
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => {
            draft.clear();
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : existing ? "Save changes" : "Save"}
        </Button>
      </div>

      {removing ? (
        <VoidDialog
          title="Remove line"
          text={`Remove ${removing.saved?.inventory_items.name ?? "this line"}? The line is voided when you save the document.`}
          confirmLabel="Remove line"
          onClose={() => setRemoving(null)}
          onVoid={async (reason) => {
            const id = removing.saved?.id;
            if (id) setRemoved((list) => [...list, { id, reason }]);
            setLines((list) => list.filter((l) => l.key !== removing.key));
            setRemoving(null);
            return null;
          }}
        />
      ) : null}
    </>
  );
}

function Problem({ text }: { text?: string }) {
  return text ? <span className="mt-1 block text-[0.8rem] font-medium text-danger-ink">{text}</span> : null;
}
