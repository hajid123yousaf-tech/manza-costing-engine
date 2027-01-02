"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Copy, Plus, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { loadExchangeRates, rowsOf, type RateRow } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { useFormDraft } from "@/lib/useFormDraft";
import { dateLabel, fmtAmt, num } from "@/lib/ledgers";
import { loadItemNames, qtyText, subTypeLabel, type NamedItem } from "@/lib/inventory";
import type { Order, OrderItem } from "@/lib/orders";
import {
  COSTS,
  CURRENCIES,
  DIRECTIONS,
  DUE_BASES,
  INCOTERMS,
  NUMBER_TAKEN,
  PAYMENT_TERMS,
  STAGES,
  TRANSPORT_MODES,
  clearShipments,
  commonUnit,
  dueDateOf,
  errorText,
  isDate,
  isNumberTaken,
  landedCost,
  lineAmount,
  lineTotals,
  loadParties,
  modeText,
  partyTypeLabel,
  stageLabel,
  type CostKey,
  type DueBasis,
  type LoadedShipment,
  type ShipmentLine,
  type TradeDirection,
  type TradeParty,
  type TransportMode,
} from "@/lib/trade";
import { Dialog, SearchSelect } from "@/components/inventory/InventoryUI";
import { DraftBanner } from "@/components/DraftBanner";
import { NewItemDialog } from "@/components/trade/NewItemDialog";
import { PartyDialog, Problem, money } from "@/components/trade/TradeUI";
import { Button, Card, ErrorNote, Field, SectionHeading, Spinner, cn } from "@/components/ui";

/* ---------- Values ---------- */

const TEXT_KEYS = [
  "incoterm", "country", "port_of_loading", "port_of_discharge", "po_no", "invoice_no", "bl_no", "vessel", "container_no",
  "seal_no", "marks", "gd_no", "lc_no", "payment_terms", "bank_details", "remarks",
] as const;
const DATE_KEYS = ["shipment_date", "eta_date", "delivery_date", "invoice_date", "bl_date", "gd_date", "due_date"] as const;
type TextKey = (typeof TEXT_KEYS)[number];
type DateKey = (typeof DATE_KEYS)[number];

interface FormState extends Record<TextKey | DateKey | CostKey, string> {
  party_id: string;
  order_id: string;
  stage: string;
  transport_mode: TransportMode;
  currency: string;
  exchange_rate: string;
  due_basis: DueBasis;
  payment_days: string;
}

const LINE_TEXTS = ["description", "hs_code", "unit", "pack_detail"] as const;
const LINE_NUMBERS = ["quantity", "unit_price", "cartons", "net_weight", "gross_weight", "cbm"] as const;
type LineKey = (typeof LINE_TEXTS)[number] | (typeof LINE_NUMBERS)[number];

interface Line extends Record<LineKey, string> {
  key: number;
  /** The saved line; missing for a line that is not saved yet. */
  id?: string;
  /** The inventory item, blank when the line has none. */
  item_id: string;
}

const emptyLine = (key: number): Line => ({
  key,
  item_id: "",
  description: "",
  hs_code: "",
  quantity: "",
  unit: "pcs",
  unit_price: "",
  cartons: "",
  net_weight: "",
  gross_weight: "",
  cbm: "",
  pack_detail: "",
});

/** A new line nobody typed in. It is not saved. */
const isBlank = (l: Line) => !l.id && !l.item_id && [...LINE_TEXTS, ...LINE_NUMBERS].every((k) => k === "unit" || !l[k].trim());

/** Zero shows as an empty field. */
const numberText = (n: number) => (num(n) === 0 ? "" : String(num(n)));

function toLine(l: ShipmentLine, key: number, withId: boolean): Line {
  const line = { ...emptyLine(key), item_id: l.item_id ?? "" };
  for (const k of LINE_TEXTS) line[k] = l[k] ?? "";
  for (const k of LINE_NUMBERS) line[k] = numberText(l[k]);
  return withId ? { ...line, id: l.id } : line;
}

/** What belongs to one shipment only and is not taken over by a duplicate. */
const NOT_COPIED = [
  "invoice_no", "bl_no", "vessel", "container_no", "seal_no", "gd_no", "lc_no", ...DATE_KEYS, ...COSTS.map((c) => c.key),
] as const;

function initialForm(direction: TradeDirection, refs: Refs, from: LoadedShipment | undefined, copy: boolean): FormState {
  const s = from?.shipment;
  const form = {
    party_id: s?.party_id ?? "",
    order_id: s?.order_id ?? "",
    stage: s && !copy ? s.stage : STAGES[direction][0],
    transport_mode: s?.transport_mode ?? "sea",
    currency: s?.currency ?? "USD",
    exchange_rate: s ? String(num(s.exchange_rate)) : rateFor(refs.rates, "USD"),
    due_basis: s?.due_basis ?? "invoice_date",
    payment_days: String(s?.payment_days ?? 0),
  } as FormState;
  for (const k of TEXT_KEYS) form[k] = s?.[k] ?? "";
  // The invoice no is the number of the shipment.
  form.invoice_no = s?.shipment_no ?? "";
  for (const k of DATE_KEYS) form[k] = s?.[k] ?? "";
  for (const c of COSTS) form[c.key] = s ? numberText(s[c.key]) : "";
  if (!s) {
    form.payment_terms = PAYMENT_TERMS[0].label;
    form.bank_details = refs.bankDetails;
  }
  if (copy) for (const k of NOT_COPIED) form[k] = "";
  return form;
}

const orNull = (text: string) => text.trim() || null;

/** The columns to save. Nothing the database fills by itself is in here. */
function toRow(f: FormState, direction: TradeDirection) {
  const row: Record<string, unknown> = {
    party_id: f.party_id,
    order_id: f.order_id || null,
    stage: f.stage,
    transport_mode: f.transport_mode,
    currency: f.currency,
    exchange_rate: Number(f.exchange_rate),
    due_basis: f.due_basis,
    payment_days: Number(f.payment_days || 0),
  };
  for (const k of TEXT_KEYS) row[k] = orNull(f[k]);
  row.shipment_no = row.invoice_no;
  for (const k of DATE_KEYS) if (k !== "due_date" || f.due_basis === "none") row[k] = f[k] || null;
  if (direction === "import") for (const c of COSTS) row[c.key] = Number(f[c.key] || 0);
  return row;
}

function toLineRow(l: Line, index: number) {
  const row: Record<string, unknown> = { line_no: index + 1, item_id: l.item_id || null };
  for (const k of LINE_TEXTS) row[k] = k === "description" || k === "unit" ? l[k].trim() : orNull(l[k]);
  for (const k of LINE_NUMBERS) row[k] = Number(l[k] || 0);
  return row;
}

const differs = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

/* ---------- Lists the form needs ---------- */

type OrderOption = Pick<Order, "id" | "order_no" | "customer_name">;

interface Refs {
  parties: TradeParty[];
  rates: RateRow[];
  orders: OrderOption[];
  /** Active items, with any other item the lines use. Empty when the user can read none. */
  items: NamedItem[];
  bankDetails: string;
  /** What could not be loaded. The form works without it. */
  warning: string | null;
}

/** The PKR rate as field text, blank when there is none. */
function rateFor(rates: RateRow[], currency: string): string {
  if (currency === "PKR") return "1";
  const rate = num(rates.find((r) => r.currency_code === currency)?.rate_to_pkr);
  return rate > 0 ? String(rate) : "";
}

interface FormProps {
  direction: TradeDirection;
  /** The shipment to edit. */
  existing?: LoadedShipment;
  /** The shipment to start a new one from. */
  copyFrom?: LoadedShipment;
  /** `changed` is false when an edit was saved without any change. */
  onSaved: (id: string, changed: boolean) => void;
  /** An edit failed after some of it was saved: load the shipment again before going on. */
  onPartlySaved?: (message: string) => void;
  /** Where Cancel goes. */
  backHref: string;
}

/** Creates a shipment, or edits `existing`. */
export function ShipmentForm(props: FormProps) {
  const { direction, existing, copyFrom } = props;
  const { can, session } = useAuth();
  const email = session?.user.email ?? "";
  const seesOrders = direction === "export" && can("orders", "view");
  const isNew = !existing && !copyFrom;
  const [refs, setRefs] = useState<Refs | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      const [parties, rates, items, orders, last] = await Promise.allSettled([
        loadParties(),
        loadExchangeRates(),
        loadItemNames(),
        seesOrders
          ? rowsOf<OrderOption>(
              supabase.from("orders").select("id, order_no, customer_name").neq("status", "Cancelled").order("order_date", { ascending: false }).limit(1000),
            )
          : [],
        isNew
          ? rowsOf<{ bank_details: string }>(
              supabase
                .from("trade_shipments")
                .select("bank_details")
                .eq("direction", direction)
                .eq("created_by_email", email)
                .not("bank_details", "is", null)
                .order("created_at", { ascending: false })
                .limit(1),
            )
          : [],
      ]);
      if (!current) return;
      if (parties.status === "rejected") return setError(errorText(parties.reason, "Could not load the parties"));
      const failed = [rates, items, orders, last].find((r) => r.status === "rejected");
      const list = orders.status === "fulfilled" ? orders.value : [];
      // An order that is no longer in the list stays on the shipment it is on.
      const linked = (existing ?? copyFrom)?.shipment;
      // The same goes for an item that is no longer active.
      const active = items.status === "fulfilled" ? items.value : [];
      const used = new Map(((existing ?? copyFrom)?.lines ?? []).flatMap((l) => (l.inventory_items ? [[l.inventory_items.id, l.inventory_items]] : [])));
      for (const i of active) used.delete(i.id);
      setRefs({
        parties: parties.value,
        rates: rates.status === "fulfilled" ? rates.value : [],
        items: [...active, ...used.values()],
        orders:
          linked?.order_id && linked.orders && !list.some((o) => o.id === linked.order_id)
            ? [...list, { id: linked.order_id, order_no: linked.orders.order_no, customer_name: "" }]
            : list,
        bankDetails: last.status === "fulfilled" ? (last.value[0]?.bank_details ?? "") : "",
        warning: failed ? `Some suggestions could not be loaded: ${errorText(failed.reason, "unknown problem")}` : null,
      });
    })();
    return () => {
      current = false;
    };
  }, [direction, existing, copyFrom, seesOrders, isNew, email]);

  if (!refs) return error ? <ErrorNote message={error} /> : <Spinner label="Loading the form…" />;
  return <FormBody {...props} refs={refs} seesOrders={seesOrders} />;
}

/* ---------- Unsaved changes ---------- */

/** Warns before the tab is closed or a link is followed while something is not saved. */
function useLeaveWarning(dirty: boolean, onLeave: () => void) {
  const router = useRouter();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    // On the window in the capture phase, so it runs before the app's own links.
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (!link?.href || (link.target && link.target !== "_self") || link.origin !== window.location.origin) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(link.pathname + link.search);
    };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  return {
    leave: (href: string) => {
      if (dirty) return setLeaveTo(href);
      onLeave();
      router.push(href);
    },
    dialog: leaveTo ? (
      <Dialog title="Unsaved changes" onClose={() => setLeaveTo(null)}>
        <p className="text-[0.9rem] text-ink">Your changes are not saved. Leave this page without saving?</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setLeaveTo(null)}>
            Stay
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              onLeave();
              router.push(leaveTo);
            }}
          >
            Leave without saving
          </Button>
        </div>
      </Dialog>
    ) : null,
  };
}

/* ---------- The form ---------- */

const termOf = (f: FormState) =>
  PAYMENT_TERMS.find((t) => t.label === f.payment_terms.trim() && t.basis === f.due_basis && String(t.days) === f.payment_days)?.label ?? "custom";

function FormBody({
  direction,
  existing,
  copyFrom,
  onSaved,
  onPartlySaved,
  backHref,
  refs,
  seesOrders,
}: FormProps & { refs: Refs; seesOrders: boolean }) {
  const info = DIRECTIONS[direction];
  const isImport = direction === "import";
  const { can } = useAuth();
  const canCreateItems = can("inventory", "edit");
  /** The database refuses any change to the lines while the shipment is in the stock. */
  const locked = !!existing?.shipment.inventory_doc_id;
  const source = existing ?? copyFrom;
  /** What the form started with: the saved values on an edit. */
  const [start] = useState(() => ({
    form: initialForm(direction, refs, source, !existing),
    lines: source?.lines.length ? source.lines.map((l, i) => toLine(l, i + 1, !!existing)) : [emptyLine(1)],
  }));
  const [form, setForm] = useState(start.form);
  const [lines, setLines] = useState(start.lines);
  const [nextKey, setNextKey] = useState(start.lines.length + 1);
  /** The line just added: its description takes the focus. */
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [terms, setTerms] = useState(() => termOf(start.form));
  const [parties, setParties] = useState(refs.parties);
  const [addingParty, setAddingParty] = useState(false);
  const [items, setItems] = useState(refs.items);
  /** The line a new inventory item is created for. */
  const [addingItemTo, setAddingItemTo] = useState<number | null>(null);
  /** Problems show after the first try to save. */
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The number the database refused. */
  const [takenNo, setTakenNo] = useState<string | null>(null);
  const [orderNote, setOrderNote] = useState<string | null>(null);

  const dirty = useMemo(() => differs(form, start.form) || differs(lines, start.lines), [form, lines, start]);
  const draft = useFormDraft(
    copyFrom ? `shipment-copy:${copyFrom.shipment.id}` : `shipment-${direction}`,
    { form, lines, terms },
    (v) => {
      setForm((f) => (locked ? { ...v.form, invoice_no: f.invoice_no } : v.form));
      setTerms(v.terms);
      if (locked) return;
      setLines(v.lines);
      setNextKey((n) => Math.max(n, ...v.lines.map((l) => l.key + 1)));
    },
    { id: existing?.shipment.id },
  );
  const { leave, dialog: leaveDialog } = useLeaveWarning(dirty, draft.clear);

  function finish(id: string, changed: boolean) {
    draft.clear();
    onSaved(id, changed);
  }

  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const patchLine = (key: number, patch: Partial<Line>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  /* ----- Choices that fill other fields ----- */

  const termPatch = (label: string): Partial<FormState> => {
    const t = PAYMENT_TERMS.find((x) => x.label === label);
    return t ? { payment_terms: t.label, due_basis: t.basis, payment_days: String(t.days) } : {};
  };

  function chooseTerms(label: string) {
    setTerms(label);
    set(termPatch(label));
  }

  /** Typing in the terms themselves makes them custom. */
  function editTerms(patch: Partial<FormState>) {
    setTerms("custom");
    set(patch);
  }

  const currencyPatch = (currency: string): Partial<FormState> => ({ currency, exchange_rate: rateFor(refs.rates, currency) });

  function chooseParty(party: TradeParty) {
    if (existing) return set({ party_id: party.id });
    // A new shipment starts with what is saved for the party.
    const knownTerms = party.default_terms && PAYMENT_TERMS.some((t) => t.label === party.default_terms);
    if (party.default_terms) setTerms(knownTerms ? party.default_terms : "custom");
    set({
      party_id: party.id,
      ...(party.country ? { country: party.country } : {}),
      ...(party.default_currency !== form.currency ? currencyPatch(party.default_currency) : {}),
      ...(party.default_terms ? (knownTerms ? termPatch(party.default_terms) : { payment_terms: party.default_terms }) : {}),
    });
  }

  /* ----- Lines ----- */

  function addLine() {
    setLines((list) => [...list, emptyLine(nextKey)]);
    setFocusKey(nextKey);
    setNextKey(nextKey + 1);
  }

  function chooseItem(key: number, item: NamedItem | undefined) {
    setLines((list) =>
      list.map((l) => {
        if (l.key !== key) return l;
        const fill = item && !l.description.trim() ? { description: item.name, unit: item.unit } : {};
        return { ...l, item_id: item?.id ?? "", ...fill };
      }),
    );
  }

  function duplicateLine(line: Line) {
    setLines((list) => list.flatMap((l) => (l.key === line.key ? [l, { ...l, id: undefined, key: nextKey }] : [l])));
    setNextKey(nextKey + 1);
  }

  async function loadOrderLines() {
    setError(null);
    setOrderNote(null);
    try {
      const items = await rowsOf<Pick<OrderItem, "product" | "size" | "quantity" | "unit_price_usd">>(
        supabase.from("order_items").select("product, size, quantity, unit_price_usd").eq("order_id", form.order_id).order("created_at", { ascending: true }),
      );
      if (items.length === 0) return setOrderNote("This order has no items.");
      // Orders are priced in USD.
      const priced = form.currency === "USD";
      const added = items.map((i, n) => ({
        ...emptyLine(nextKey + n),
        description: [i.product, i.size].filter(Boolean).join(", "),
        quantity: numberText(i.quantity),
        unit_price: priced ? numberText(i.unit_price_usd) : "",
      }));
      setLines((list) => [...list.filter((l) => !isBlank(l)), ...added]);
      setNextKey(nextKey + items.length);
      setOrderNote(
        `${items.length} ${items.length === 1 ? "line" : "lines"} added from the order.${priced ? "" : ` The order prices are in USD, so enter the prices in ${form.currency}.`}`,
      );
    } catch (e) {
      setError(errorText(e, "Could not load the order items"));
    }
  }

  /* ----- Checks ----- */

  const filled = lines.filter((l) => !isBlank(l));
  const dateProblem = (key: DateKey) => (form[key] && !isDate(form[key]) ? "Enter a date from the year 2000 or later." : undefined);
  const notNegative = (text: string) => (Number(text || 0) >= 0 ? undefined : "Must be zero or more.");
  const invoiceNo = form.invoice_no.trim();
  const problems = {
    invoice_no: !invoiceNo ? `Enter the ${isImport ? "supplier invoice no" : "invoice no"}.` : undefined,
    party_id: form.party_id ? undefined : "Choose a party.",
    exchange_rate: Number(form.exchange_rate) > 0 ? undefined : "Enter a rate above 0.",
    payment_days: /^\d{1,4}$/.test(form.payment_days || "0") ? undefined : "Enter a whole number of days.",
    lines: filled.length > 0 ? undefined : "Add at least one line.",
    ...Object.fromEntries(DATE_KEYS.map((k) => [k, k === "due_date" && form.due_basis !== "none" ? undefined : dateProblem(k)])),
    ...(isImport ? Object.fromEntries(COSTS.map((c) => [c.key, notNegative(form[c.key])])) : {}),
  } as Partial<Record<keyof FormState | "lines", string>>;
  const lineProblems = (l: Line): Partial<Record<LineKey, string>> => ({
    description: l.description.trim() ? undefined : "Enter a description.",
    quantity: Number(l.quantity) > 0 ? undefined : "Must be above 0.",
    unit: l.unit.trim() ? undefined : "Enter a unit.",
    ...Object.fromEntries(LINE_NUMBERS.filter((k) => k !== "quantity").map((k) => [k, notNegative(l[k])])),
  });
  const invalid = Object.values(problems).some(Boolean) || filled.some((l) => Object.values(lineProblems(l)).some(Boolean));
  const shownProblem = (key: keyof typeof problems) => <Problem text={tried ? problems[key] : undefined} />;

  /* ----- Saving ----- */

  const partyName = (id: string) => parties.find((p) => p.id === id)?.name ?? null;

  async function create() {
    const saved = await rowsOf<{ id: string; shipment_no: string }>(
      supabase
        .from("trade_shipments")
        .insert({ ...toRow(form, direction), direction, party_name: partyName(form.party_id) })
        .select("id, shipment_no"),
    );
    const { id, shipment_no } = saved[0];
    const { error: lineErr } = await supabase.from("trade_shipment_lines").insert(filled.map((l, i) => ({ ...toLineRow(l, i), shipment_id: id })));
    if (!lineErr) return finish(id, true);
    // A shipment must not stay posted without its lines. Users who may only add cannot void it.
    const { data } = await supabase.from("trade_shipments").update({ status: "void", void_reason: "Save failed" }).eq("id", id).select("id");
    setError(
      data?.length
        ? `Not saved: ${lineErr.message}. The empty shipment ${shipment_no} was voided.`
        : `The lines were not saved: ${lineErr.message}. The empty shipment ${shipment_no} was left in the list. Ask someone with full edit access to void it.`,
    );
  }

  async function edit({ shipment }: LoadedShipment) {
    const before = toRow(start.form, direction);
    const patch = Object.fromEntries(Object.entries(toRow(form, direction)).filter(([k, v]) => differs(v, before[k])));
    if ("party_id" in patch) patch.party_name = partyName(form.party_id);

    const savedRows = new Map(start.lines.map((l, i) => [l.id, toLineRow(l, i)]));
    const rows = filled.map((l, i) => ({ id: l.id, row: toLineRow(l, i) }));
    const added = rows.filter((r) => !r.id).map((r) => ({ ...r.row, shipment_id: shipment.id }));
    const changed = rows.filter((r) => r.id && differs(r.row, savedRows.get(r.id))).map((r) => ({ ...r.row, id: r.id, shipment_id: shipment.id }));
    const removed = start.lines.flatMap((l) => (l.id && !filled.some((x) => x.id === l.id) ? [l.id] : []));
    const headerChanged = Object.keys(patch).length > 0;
    if (!headerChanged && added.length + changed.length + removed.length === 0) return finish(shipment.id, false);

    // Also makes sure nobody voided it in the meantime.
    const query = headerChanged
      ? supabase.from("trade_shipments").update(patch).eq("id", shipment.id).eq("status", "posted").select("id")
      : supabase.from("trade_shipments").select("id").eq("id", shipment.id).eq("status", "posted");
    if ((await rowsOf(query)).length === 0) return setError("The shipment could not be changed. Someone may have voided it.");

    const table = () => supabase.from("trade_shipment_lines");
    try {
      // New and changed lines first, so a failure never leaves the shipment without lines.
      if (added.length > 0) await rowsOf(table().insert(added).select("id"));
      if (changed.length > 0) await rowsOf(table().upsert(changed).select("id"));
      if (removed.length > 0) await rowsOf(table().delete().in("id", removed).select("id"));
    } catch (e) {
      clearShipments();
      draft.clear();
      onPartlySaved?.(`Not everything was saved: ${errorText(e, "unknown problem")} The form now shows what is saved. Check it and save again.`);
      return;
    }
    clearShipments();
    finish(shipment.id, true);
  }

  async function save() {
    setTried(true);
    setError(null);
    setTakenNo(null);
    if (invalid) return;
    setBusy(true);
    try {
      await (existing ? edit(existing) : create());
    } catch (e) {
      if (isNumberTaken(e)) setTakenNo(invoiceNo);
      setError(errorText(e, "The shipment could not be saved"));
    } finally {
      clearShipments();
      setBusy(false);
    }
  }

  /* ----- Layout ----- */

  const totals = lineTotals(filled);
  const unit = filled.length > 0 ? commonUnit(filled) : null;
  const dueDate = dueDateOf({ ...form, payment_days: num(form.payment_days) });
  const landed = landedCost({ ...form, invoice_amount: totals.amount });
  const sections = [
    { id: "basics", label: "Basics" },
    { id: "items", label: "Items" },
    { id: "documents", label: "Documents and customs" },
    { id: "payment", label: "Payment terms" },
    ...(isImport ? [{ id: "costs", label: "Costs" }] : []),
  ];

  const text = (key: TextKey, label: string) => (
    <Field label={label}>
      <input className="field" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  const date = (key: DateKey, label: string) => (
    <Field label={label}>
      <input type="date" min="2000-01-01" className="field" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
      {shownProblem(key)}
    </Field>
  );
  const grid = "grid grid-cols-1 gap-4 sm:grid-cols-2";

  return (
    <>
      <DraftBanner draft={draft} />
      {refs.warning ? <ErrorNote message={refs.warning} /> : null}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[8.5rem_minmax(0,1fr)_13rem]">
        <nav className="flex flex-wrap gap-1 lg:sticky lg:top-4 lg:flex-col" aria-label="Form sections">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              className="rounded-xl px-3 py-1.5 text-left text-[0.85rem] font-medium text-ink-soft transition-colors hover:bg-surface hover:text-ink"
              onClick={() => document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              {s.label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-5">
          <FormSection id="basics" title="Basics">
            <div className={grid}>
              <div className="sm:col-span-2">
                <Field
                  label={isImport ? "Supplier invoice no" : "Invoice no"}
                  hint={locked ? "Unpost from inventory to change the number" : undefined}
                >
                  <input className="field" value={form.invoice_no} readOnly={locked} onChange={(e) => set({ invoice_no: e.target.value })} />
                  {invoiceNo && invoiceNo === takenNo ? <Problem text={NUMBER_TAKEN} /> : shownProblem("invoice_no")}
                </Field>
              </div>
              <div className="sm:col-span-2">
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field label="Party">
                      <SearchSelect
                        options={parties
                          .filter((p) => p.is_active || p.id === form.party_id)
                          .map((p) => ({ id: p.id, label: p.name, hint: [partyTypeLabel(p.party_type), p.country].filter(Boolean).join(", ") }))}
                        value={form.party_id}
                        onChange={(id) => {
                          const party = parties.find((p) => p.id === id);
                          if (party) chooseParty(party);
                        }}
                        label="Party"
                        placeholder="Type to search parties"
                      />
                    </Field>
                  </div>
                  <Button onClick={() => setAddingParty(true)}>
                    <Plus size={16} /> New party
                  </Button>
                </div>
                {shownProblem("party_id")}
              </div>
              {seesOrders ? (
                <div className="sm:col-span-2">
                  <Field label="Link to order (optional)">
                    <SearchSelect
                      options={[
                        { id: "", label: "No order" },
                        ...refs.orders.map((o) => ({ id: o.id, label: [o.order_no, o.customer_name].filter(Boolean).join(", ") })),
                      ]}
                      value={form.order_id}
                      onChange={(order_id) => set({ order_id })}
                      label="Link to order"
                      placeholder="Type to search orders"
                    />
                  </Field>
                </div>
              ) : null}
              {text("po_no", "PO no")}
              <Field label="Incoterm">
                <select className="field" value={form.incoterm} onChange={(e) => set({ incoterm: e.target.value })}>
                  <option value="">None</option>
                  {INCOTERMS.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
              <Field label="Transport mode">
                <select className="field" value={form.transport_mode} onChange={(e) => set({ transport_mode: e.target.value as TransportMode })}>
                  {TRANSPORT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {modeText(m)}
                    </option>
                  ))}
                </select>
              </Field>
              {text("country", "Country")}
              {text("port_of_loading", "Port of loading")}
              {text("port_of_discharge", "Port of discharge")}
              {date("shipment_date", "Shipment date")}
              {date("eta_date", "ETA")}
              {date("delivery_date", isImport ? "Arrival date" : "Delivery date")}
              <Field label="Stage">
                <select className="field" value={form.stage} onChange={(e) => set({ stage: e.target.value })}>
                  {STAGES[direction].map((s) => (
                    <option key={s} value={s}>
                      {stageLabel(s)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </FormSection>

          <FormSection
            id="items"
            title="Items"
            action={seesOrders && form.order_id && !locked ? <Button onClick={() => void loadOrderLines()}>Load lines from order</Button> : undefined}
          >
            {locked ? (
              <p className="mb-3 rounded-xl border border-hairline bg-draft-bg px-4 py-2.5 text-[0.88rem] font-medium text-draft-ink">
                Unpost from inventory to change the lines
              </p>
            ) : null}
            {orderNote ? <p className="mb-3 text-[0.86rem] text-ink-soft">{orderNote}</p> : null}
            <LinesTable
              locked={locked}
              items={items.length > 0 || canCreateItems ? items : null}
              onItem={chooseItem}
              onCreateItem={canCreateItems ? setAddingItemTo : undefined}
              lines={lines}
              currency={form.currency}
              focusKey={focusKey}
              problemsOf={(l) => (tried && !isBlank(l) ? lineProblems(l) : {})}
              onChange={patchLine}
              onAdd={addLine}
              onDuplicate={duplicateLine}
              onRemove={(line) => setLines((list) => list.filter((l) => l.key !== line.key))}
              totals={totals}
              unit={unit}
            />
            {shownProblem("lines")}
            {locked ? null : (
              <Button className="mt-4" onClick={addLine}>
                <Plus size={16} /> Add line
              </Button>
            )}
          </FormSection>

          <FormSection id="documents" title="Documents and customs">
            <div className={grid}>
              {date("invoice_date", "Invoice date")}
              {text("bl_no", "BL no")}
              {date("bl_date", "BL date")}
              {text("vessel", "Vessel")}
              {text("container_no", "Container no")}
              {text("seal_no", "Seal no")}
              {text("lc_no", "LC no")}
              {text("gd_no", "GD no")}
              {date("gd_date", "GD date")}
              <div className="sm:col-span-2">
                <Field label="Shipping marks">
                  <textarea className="field" rows={2} value={form.marks} onChange={(e) => set({ marks: e.target.value })} />
                </Field>
              </div>
            </div>
          </FormSection>

          <FormSection id="payment" title="Payment terms">
            <div className={grid}>
              <Field label="Preset">
                <select className="field" value={terms} onChange={(e) => chooseTerms(e.target.value)}>
                  {PAYMENT_TERMS.map((t) => (
                    <option key={t.label}>{t.label}</option>
                  ))}
                  <option value="custom">Custom</option>
                </select>
              </Field>
              <Field label="Payment terms">
                <input className="field" value={form.payment_terms} onChange={(e) => editTerms({ payment_terms: e.target.value })} />
              </Field>
              <Field label="Due date counts from">
                <select className="field" value={form.due_basis} onChange={(e) => editTerms({ due_basis: e.target.value as DueBasis })}>
                  {DUE_BASES.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </Field>
              {form.due_basis === "none" ? (
                date("due_date", "Due date")
              ) : (
                <Field label="Days" hint={dueDate ? `Due date: ${dateLabel(dueDate)}` : "The due date shows once the date it counts from is filled in."}>
                  <input type="number" min="0" step="1" className="field" value={form.payment_days} onChange={(e) => editTerms({ payment_days: e.target.value })} />
                  {shownProblem("payment_days")}
                </Field>
              )}
              <Field label="Currency">
                <select className="field" value={form.currency} onChange={(e) => set(currencyPatch(e.target.value))}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Exchange rate to PKR">
                <input
                  type="number"
                  min="0"
                  step="any"
                  className="field"
                  value={form.exchange_rate}
                  disabled={form.currency === "PKR"}
                  onChange={(e) => set({ exchange_rate: e.target.value })}
                />
                {shownProblem("exchange_rate")}
              </Field>
              <div className="sm:col-span-2">
                <Field label="Bank details" hint={!source && refs.bankDetails ? "Filled from your last shipment." : undefined}>
                  <textarea className="field" rows={4} value={form.bank_details} onChange={(e) => set({ bank_details: e.target.value })} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Remarks">
                  <textarea className="field" rows={2} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} />
                </Field>
              </div>
            </div>
          </FormSection>

          {isImport ? (
            <FormSection id="costs" title="Costs for imports" description="All in PKR.">
              <div className={grid}>
                {COSTS.map((c) => (
                  <Field key={c.key} label={c.label}>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="field"
                      value={form[c.key]}
                      onChange={(e) => set({ [c.key]: e.target.value })}
                    />
                    {shownProblem(c.key)}
                  </Field>
                ))}
              </div>
              <p className="mt-4 text-[0.95rem] font-bold text-ink">Total landed cost: PKR {fmtAmt(landed.total)}</p>
            </FormSection>
          ) : null}
        </div>

        <aside className="lg:sticky lg:top-4">
          <Card className="p-4">
            <p className="text-[0.95rem] font-semibold text-ink">Summary</p>
            <dl className="mt-3 space-y-2 text-[0.84rem]">
              {[
                { label: "Lines", value: String(filled.length) },
                { label: "Quantity", value: filled.length === 0 ? "0" : unit ? `${qtyText(totals.quantity)} ${unit}` : "Mixed units" },
                { label: "Cartons", value: qtyText(totals.cartons) },
                { label: "Net weight", value: `${qtyText(totals.net_weight)} kg` },
                { label: "Gross weight", value: `${qtyText(totals.gross_weight)} kg` },
                { label: "CBM", value: qtyText(totals.cbm) },
                { label: "Currency", value: form.currency },
                { label: "Due date", value: dueDate ? dateLabel(dueDate) : "-" },
              ].map((r) => (
                <div key={r.label} className="flex justify-between gap-2">
                  <dt className="text-ink-soft">{r.label}</dt>
                  <dd className="text-right tabular-nums text-ink">{r.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 border-t border-hairline pt-3 text-[0.8rem] text-ink-soft">Invoice amount</p>
            <p className="text-[1.1rem] font-bold tabular-nums text-ink">{money(form.currency, totals.amount)}</p>
            {form.currency !== "PKR" ? <p className="text-[0.8rem] tabular-nums text-ink-soft">PKR {fmtAmt(landed.goods)}</p> : null}
            {isImport ? (
              <>
                <p className="mt-2 text-[0.8rem] text-ink-soft">Total landed cost</p>
                <p className="font-bold tabular-nums text-ink">PKR {fmtAmt(landed.total)}</p>
              </>
            ) : null}
          </Card>
        </aside>
      </div>

      <div className="mt-5">
        {tried && invalid ? <ErrorNote message="Not saved yet. Correct the fields marked above." /> : null}
        {error ? <ErrorNote message={error} /> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => leave(backHref)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : existing ? "Save changes" : `Save ${info.label.toLowerCase()}`}
          </Button>
        </div>
      </div>

      {addingParty ? (
        <PartyDialog
          defaultType={isImport ? "supplier" : "customer"}
          onClose={() => setAddingParty(false)}
          onSaved={(party) => {
            setParties((list) => [...list, party].sort((a, b) => a.name.localeCompare(b.name)));
            chooseParty(party);
            setAddingParty(false);
          }}
        />
      ) : null}
      {addingItemTo !== null ? (
        <NewItemDialog
          onClose={() => setAddingItemTo(null)}
          onSaved={(item) => {
            setItems((list) => [...list, item].sort((a, b) => a.name.localeCompare(b.name)));
            chooseItem(addingItemTo, item);
            setAddingItemTo(null);
          }}
        />
      ) : null}
      {leaveDialog}
    </>
  );
}

function FormSection({ id, title, description, action, children }: { id: string; title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4">
      <Card className="p-5">
        <SectionHeading title={title} description={description} action={action} />
        {children}
      </Card>
    </section>
  );
}

/* ---------- Items table ---------- */

const COLUMNS: { key: LineKey | "amount"; label: string; width: string; number?: boolean }[] = [
  { key: "description", label: "Description", width: "min-w-[14rem]" },
  { key: "hs_code", label: "HS code", width: "min-w-[7rem]" },
  { key: "quantity", label: "Quantity", width: "min-w-[6.5rem]", number: true },
  { key: "unit", label: "Unit", width: "min-w-[5rem]" },
  { key: "unit_price", label: "Unit price", width: "min-w-[6.5rem]", number: true },
  { key: "amount", label: "Amount", width: "min-w-[7rem]", number: true },
  { key: "cartons", label: "Cartons", width: "min-w-[5.5rem]", number: true },
  { key: "net_weight", label: "Net weight (kg)", width: "min-w-[6.5rem]", number: true },
  { key: "gross_weight", label: "Gross weight (kg)", width: "min-w-[6.5rem]", number: true },
  { key: "cbm", label: "CBM", width: "min-w-[5.5rem]", number: true },
  { key: "pack_detail", label: "Pack detail", width: "min-w-[10rem]" },
];

function LinesTable({
  locked,
  items,
  onItem,
  onCreateItem,
  lines,
  currency,
  focusKey,
  problemsOf,
  onChange,
  onAdd,
  onDuplicate,
  onRemove,
  totals,
  unit,
}: {
  /** Read only. */
  locked: boolean;
  /** Null hides the inventory item column. */
  items: NamedItem[] | null;
  onItem: (key: number, item: NamedItem | undefined) => void;
  /** Left out when the user may not create items. */
  onCreateItem?: (key: number) => void;
  lines: Line[];
  currency: string;
  focusKey: number | null;
  problemsOf: (l: Line) => Partial<Record<LineKey, string>>;
  onChange: (key: number, patch: Partial<Line>) => void;
  onAdd: () => void;
  onDuplicate: (line: Line) => void;
  onRemove: (line: Line) => void;
  totals: ReturnType<typeof lineTotals>;
  /** The unit of every line; null when they differ. */
  unit: string | null;
}) {
  const sums: Partial<Record<LineKey | "amount", string>> = {
    description: "Total",
    quantity: unit ? qtyText(totals.quantity) : "",
    unit: unit ?? "",
    amount: money(currency, totals.amount),
    cartons: qtyText(totals.cartons),
    net_weight: qtyText(totals.net_weight),
    gross_weight: qtyText(totals.gross_weight),
    cbm: qtyText(totals.cbm),
  };
  const itemOptions = useMemo(
    () => [
      { id: "", label: "No item" },
      ...(items ?? []).map((i) => ({ id: i.id, label: i.name, badge: subTypeLabel(i), hint: i.unit })),
    ],
    [items],
  );
  return (
    <fieldset disabled={locked} className={cn("min-w-0 overflow-x-auto", locked && "opacity-75")}>
      <table className="w-full text-left text-[0.86rem]">
        <thead>
          <tr className="border-b border-hairline text-[0.78rem] text-ink-soft">
            <th className="px-1.5 py-2 font-medium">No</th>
            {items ? <th className="min-w-[12rem] px-1.5 py-2 font-medium">Inventory item</th> : null}
            {COLUMNS.map((c) => (
              <th key={c.key} className={cn("px-1.5 py-2 font-medium", c.width, c.number && "text-right")}>
                {c.label}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => {
            const problems = problemsOf(l);
            return (
              <tr key={l.key} className="align-top">
                <td className="px-1.5 py-3 text-ink-soft">{i + 1}</td>
                {items ? (
                  <td className="px-1 py-1.5">
                    <SearchSelect
                      floating
                      options={itemOptions}
                      value={l.item_id}
                      onChange={(id) => onItem(l.key, items.find((x) => x.id === id))}
                      label={`Line ${i + 1} inventory item`}
                      placeholder="No item"
                      action={onCreateItem ? { label: "Create new item", onSelect: () => onCreateItem(l.key) } : undefined}
                      note={onCreateItem ? undefined : "Ask an inventory editor to create the item"}
                    />
                  </td>
                ) : null}
                {COLUMNS.map((c) =>
                  c.key === "amount" ? (
                    <td key={c.key} className="whitespace-nowrap px-1.5 py-3 text-right tabular-nums text-ink">
                      {fmtAmt(lineAmount(l))}
                    </td>
                  ) : (
                    <td key={c.key} className="px-1 py-1.5">
                      <LineInput
                        line={l}
                        field={c.key}
                        label={`Line ${i + 1} ${c.label.toLowerCase()}`}
                        number={c.number}
                        autoFocus={c.key === "description" && l.key === focusKey}
                        onChange={onChange}
                        // Enter in the last field of the last line adds a line.
                        onEnter={c.key === "pack_detail" && i === lines.length - 1 ? onAdd : undefined}
                      />
                      <Problem text={problems[c.key]} />
                    </td>
                  ),
                )}
                <td className="whitespace-nowrap px-1 py-1.5">
                  <Button variant="ghost" className="px-2" title="Duplicate line" aria-label={`Duplicate line ${i + 1}`} onClick={() => onDuplicate(l)}>
                    <Copy size={15} />
                  </Button>
                  <Button variant="ghost" className="px-2 text-danger-ink" title="Remove line" aria-label={`Remove line ${i + 1}`} onClick={() => onRemove(l)}>
                    <X size={15} />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-hairline bg-canvas font-semibold text-ink">
            <td />
            {items ? <td /> : null}
            {COLUMNS.map((c) => (
              <td key={c.key} className={cn("whitespace-nowrap px-1.5 py-2.5", c.number && "text-right tabular-nums")}>
                {sums[c.key]}
              </td>
            ))}
            <td />
          </tr>
        </tfoot>
      </table>
    </fieldset>
  );
}

function LineInput({
  line,
  field,
  label,
  number,
  autoFocus,
  onChange,
  onEnter,
}: {
  line: Line;
  field: LineKey;
  label: string;
  number?: boolean;
  autoFocus: boolean;
  onChange: (key: number, patch: Partial<Line>) => void;
  onEnter?: () => void;
}) {
  return (
    <input
      type={number ? "number" : "text"}
      min={number ? "0" : undefined}
      step={number ? "any" : undefined}
      className={cn("field px-2! text-[0.86rem]!", number && "text-right tabular-nums")}
      value={line[field]}
      autoFocus={autoFocus}
      aria-label={label}
      onChange={(e) => onChange(line.key, { [field]: e.target.value })}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !onEnter) return;
        e.preventDefault();
        onEnter();
      }}
    />
  );
}
