/** Standalone stock register (tables: inventory_items, inventory_entries, inventory_documents). */
import { cached, clearCache, rowsOf } from "./dataCache";
import { formatNumber } from "./format";
import { num, periodFor, round2 } from "./ledgers";
import { fetchAllPages } from "./ledgersData";
import { supabase } from "./supabase";

export const CATEGORIES = [
  { value: "yarn", label: "Yarn and raw material" },
  { value: "fabric", label: "Fabric" },
  { value: "finished", label: "Finished goods" },
  { value: "packing", label: "Packing and accessories" },
] as const;
export type Category = (typeof CATEGORIES)[number]["value"];

/** Item types (inventory_items.sub_type) by category. Finished goods have none. */
export const SUB_TYPES: Record<Category, readonly { value: string; label: string }[]> = {
  yarn: [
    { value: "yarn", label: "Yarn" },
    { value: "fibre", label: "Fibre" },
    { value: "chemical", label: "Chemical and dye" },
    { value: "other_raw", label: "Other raw material" },
  ],
  fabric: [
    { value: "grey", label: "Grey fabric" },
    { value: "dyed", label: "Dyed fabric" },
    { value: "printed", label: "Printed fabric" },
    { value: "finished", label: "Finished fabric" },
    { value: "laminated", label: "Laminated (TPU) fabric" },
    { value: "wastage", label: "Wastage" },
    { value: "b_grade", label: "B grade / rejected" },
    { value: "sample", label: "Sample" },
  ],
  packing: [
    { value: "accessory", label: "Accessory" },
    { value: "label", label: "Label and tag" },
    { value: "packaging", label: "Packaging" },
    { value: "other", label: "Other" },
  ],
  finished: [],
};

export type Direction = "in" | "out";
export type DocType = "gatepass" | "utilization";
export type InventoryStatus = "posted" | "void";

export const REASONS: Record<Direction, string[]> = {
  in: ["Purchase", "Production return", "Opening", "Other"],
  out: ["Production issue", "Sale", "Wastage", "Other"],
};

/** Reasons stored as codes on document lines. Manual entries store the text itself. */
const REASON_LABELS: Record<string, string> = { gate_in: "Gate in", gate_out: "Gate out", utilization: "Utilization", import: "Import", export: "Export", other: "Other" };
export const reasonLabel = (reason: string | null) => (reason ? (REASON_LABELS[reason] ?? reason) : "-");

/** The three parts of the documents area. */
export type DocKind = "gate_in" | "gate_out" | "utilization";

interface KindInfo {
  type: DocType;
  direction: Direction;
  /** Its list page. */
  href: string;
  label: string;
  /** Printed at the top of the document. */
  title: string;
  supplierLabel: string;
  empty: string;
}

/** The key is also the reason stored on the lines. */
export const DOC_KINDS: Record<DocKind, KindInfo> = {
  gate_in: {
    type: "gatepass",
    direction: "in",
    href: "/inventory/gate-in",
    label: "Gate In",
    title: "GATE PASS - IN",
    supplierLabel: "Received from",
    empty: "No gate passes yet",
  },
  gate_out: {
    type: "gatepass",
    direction: "out",
    href: "/inventory/gate-out",
    label: "Gate Out",
    title: "GATE PASS - OUT",
    supplierLabel: "Sent to",
    empty: "No gate passes yet",
  },
  utilization: {
    type: "utilization",
    direction: "out",
    href: "/inventory/utilization",
    label: "Utilization",
    title: "UTILIZATION",
    supplierLabel: "Supplier",
    empty: "No utilizations yet",
  },
};
export const DOC_KIND_LIST = Object.keys(DOC_KINDS) as DocKind[];

export const kindOf = (d: { doc_type: DocType; direction: Direction }): DocKind =>
  d.doc_type === "utilization" ? "utilization" : d.direction === "in" ? "gate_in" : "gate_out";

/** The permission key for a document type. */
export const docModule = (t: DocType): `inventory_${DocType}` => `inventory_${t}`;

export interface InventoryItem {
  id: string;
  name: string;
  category: Category;
  unit: string;
  opening_qty: number;
  opening_rate: number;
  min_level: number | null;
  is_active: boolean;
  sub_type: string | null;
}

/** All a user without stock access may see of an item. */
export type NamedItem = Pick<InventoryItem, "id" | "name" | "unit" | "category" | "sub_type">;

/** Who changed a record, and when. The emails and voided_at are filled by the database. */
export interface RecordStamps {
  created_at: string;
  /** Not filled by the database: send it with every change. */
  updated_at: string;
  created_by_email: string | null;
  updated_by_email: string | null;
}

export interface VoidStamps {
  status: InventoryStatus;
  void_reason: string | null;
  voided_by_email: string | null;
  voided_at: string | null;
}

export interface StockEntry {
  item_id: string;
  direction: Direction;
  quantity: number;
  rate: number | null;
  /** Set on entries posted from an import or export shipment. */
  shipment_id: string | null;
}

export interface Stock {
  onHand: number;
  /** Rate of the latest 'in' entry that has one. */
  lastRate: number | null;
  averageRate: number;
  value: number;
}

export type StockItem = InventoryItem & Stock & {
  /** Has posted stock from an import shipment. */
  imported: boolean;
};

/** Stock that came in from an import shipment. */
export const isImported = (e: Pick<StockEntry, "direction" | "shipment_id">) => !!e.shipment_id && e.direction === "in";

export const ITEM_COLUMNS = "id, name, category, unit, opening_qty, opening_rate, min_level, is_active, sub_type";

export const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? c;
export const subTypeLabel = (i: Pick<InventoryItem, "category" | "sub_type">) =>
  i.sub_type ? (SUB_TYPES[i.category]?.find((x) => x.value === i.sub_type)?.label ?? i.sub_type) : null;
/** The types of a category, with any other type its items use. */
export function typesFor(category: Category, items: NamedItem[]): { value: string; label: string }[] {
  const types = [...SUB_TYPES[category]];
  for (const i of items)
    if (i.category === category && i.sub_type && !types.some((t) => t.value === i.sub_type)) types.push({ value: i.sub_type, label: i.sub_type });
  return types;
}
export const qtyText = (n: number) => formatNumber(n, 3);
/** Clears floating point noise from summed quantities. */
export const roundQty = (n: number) => Math.round(n * 1000) / 1000;
export const amountOf = (quantity: number | string, rate: number | string | null) => round2(num(quantity) * num(rate));
/** The total quantity, one figure per unit: "1,075 pcs, 120 kg". Units with nothing in stock are left out. */
export function quantityByUnit(rows: { unit: string; quantity: number }[]): string {
  const totals = new Map<string, number>();
  for (const r of rows) totals.set(r.unit, (totals.get(r.unit) ?? 0) + r.quantity);
  const inStock = [...totals].map(([unit, n]) => ({ unit, n: roundQty(n) })).filter((t) => t.n !== 0);
  if (inStock.length === 0) return totals.size === 1 ? `0 ${[...totals.keys()][0]}` : "0";
  return inStock
    .sort((a, b) => b.n - a.n)
    .map((t) => `${qtyText(t.n)} ${t.unit}`)
    .join(", ");
}
export const isLow = (i: InventoryItem & Stock) => i.min_level !== null && i.onHand <= i.min_level;

export function cleanItem<T extends InventoryItem>(i: T): T {
  return {
    ...i,
    opening_qty: num(i.opening_qty),
    opening_rate: num(i.opening_rate),
    min_level: i.min_level === null ? null : num(i.min_level),
  };
}

/**
 * `entries` must be this item's posted entries, oldest first.
 * The average rate covers only what came in with a rate above 0, so entries without one do not pull it down.
 */
export function computeStock(item: Pick<InventoryItem, "opening_qty" | "opening_rate">, entries: Omit<StockEntry, "item_id" | "shipment_id">[]): Stock {
  let received = item.opening_qty;
  let rated = item.opening_rate > 0 ? item.opening_qty : 0;
  let ratedValue = rated * item.opening_rate;
  let issued = 0;
  let lastRate: number | null = null;
  for (const e of entries) {
    const quantity = num(e.quantity);
    if (e.direction === "out") {
      issued += quantity;
      continue;
    }
    received += quantity;
    if (e.rate === null) continue;
    const rate = num(e.rate);
    lastRate = rate;
    if (rate > 0) {
      rated += quantity;
      ratedValue += quantity * rate;
    }
  }
  const onHand = roundQty(received - issued);
  const averageRate = rated > 0 ? ratedValue / rated : 0;
  return { onHand, lastRate, averageRate, value: round2(onHand * averageRate) };
}

/* Cached for 60 seconds: call clearInventoryCaches after every write. */

export const clearInventoryCaches = () => clearCache("inventory_items", "inventory_entries", "inventory_documents");

/** Active items by name, without quantities or rates. */
export function loadItemNames(): Promise<NamedItem[]> {
  return cached("inventory_items:names", () =>
    fetchAllPages<NamedItem>("inventory_items", "id, name, unit, category, sub_type", ["name", "id"], (q) => q.eq("is_active", true)),
  );
}

/** Every item by name, inactive ones too. */
export function loadItems(): Promise<InventoryItem[]> {
  return cached("inventory_items:all", async () =>
    (await fetchAllPages<InventoryItem>("inventory_items", ITEM_COLUMNS, ["name", "id"])).map(cleanItem),
  );
}

/** Posted entries, oldest first, with only what the stock figures need. */
const loadPostedEntries = () =>
  cached("inventory_entries:posted", () =>
    fetchAllPages<StockEntry>(
      "inventory_entries",
      "item_id, direction, quantity, rate, shipment_id",
      ["entry_date", "created_at", "id"],
      (q) => q.eq("status", "posted"),
    ),
  );

/** Items (by name) with their current stock. */
export async function loadStockItems(includeInactive = false): Promise<StockItem[]> {
  const [items, entries] = await Promise.all([loadItems(), loadPostedEntries()]);
  const byItem = new Map<string, StockEntry[]>();
  for (const e of entries) {
    const list = byItem.get(e.item_id);
    if (list) list.push(e);
    else byItem.set(e.item_id, [e]);
  }
  return items
    .filter((item) => includeInactive || item.is_active)
    .map((item) => {
      const own = byItem.get(item.id) ?? [];
      return { ...item, ...computeStock(item, own), imported: own.some(isImported) };
    });
}

/** Posted documents dated this month. Kinds the user may not view count as 0, so do not show those. */
export const loadGateCounts = () =>
  cached("inventory_documents:month", async () => {
    const month = periodFor("this_month");
    const count = async (kind: DocKind) => {
      const { count: n, error } = await supabase
        .from("inventory_documents")
        .select("id", { count: "exact", head: true })
        .eq("doc_type", DOC_KINDS[kind].type)
        .eq("direction", DOC_KINDS[kind].direction)
        .eq("status", "posted")
        .gte("doc_date", month.from ?? "")
        .lte("doc_date", month.to ?? "");
      if (error) throw new Error(error.message || "Could not count the documents.");
      return n ?? 0;
    };
    const [gateIn, gateOut, utilization] = await Promise.all([count("gate_in"), count("gate_out"), count("utilization")]);
    return { gateIn, gateOut, utilization };
  });

export type RecentDocument = Pick<
  InventoryDocumentData,
  "id" | "doc_type" | "direction" | "doc_no" | "doc_date" | "supplier_name" | "destination" | "status"
>;

/** The last 6 documents of the types the user may view. */
export const loadRecentDocuments = (types: DocType[]) =>
  cached(`inventory_documents:recent:${types.join("+")}`, () =>
    rowsOf<RecentDocument>(
      supabase
        .from("inventory_documents")
        .select("id, doc_type, direction, doc_no, doc_date, supplier_name, destination, status")
        .in("doc_type", types)
        .order("created_at", { ascending: false })
        .limit(6),
    ),
  );

/* ---------- Documents ---------- */

export interface GateSupplier {
  id: string;
  name: string;
}

/** Supplier names only: inventory pages never read ledger_suppliers. */
export const loadGateSuppliers = () => cached("ledger_suppliers:gate", () => rowsOf<GateSupplier>(supabase.rpc("gate_suppliers")));

export interface InventoryDocumentData extends RecordStamps, VoidStamps {
  id: string;
  doc_type: DocType;
  direction: Direction;
  doc_no: string;
  doc_date: string;
  supplier_id: string | null;
  supplier_name: string | null;
  reference: string | null;
  vehicle_no: string | null;
  driver_name: string | null;
  /** A typed supplier name on a gate pass, what the goods were used for on a utilization. */
  destination: string | null;
  remarks: string | null;
  /** Set when an import or export shipment posted it. It is changed there only. */
  shipment_id: string | null;
}

export interface InventoryDocumentLine extends VoidStamps {
  id: string;
  item_id: string;
  entry_date: string;
  quantity: number;
  /** Not loaded for users without stock access. */
  rate?: number | null;
  party: string | null;
  reference_no: string | null;
  note: string | null;
  inventory_items: NamedItem;
}

const DOCUMENT_COLUMNS =
  "id, doc_type, direction, doc_no, doc_date, supplier_id, supplier_name, reference, vehicle_no, driver_name, destination, remarks, shipment_id, " +
  "status, void_reason, voided_by_email, voided_at, created_at, updated_at, created_by_email, updated_by_email";
const LINE_COLUMNS =
  "id, item_id, entry_date, quantity, party, reference_no, note, status, void_reason, voided_by_email, voided_at, " +
  "inventory_items(id, name, unit, category, sub_type)";

export interface LoadedDocument {
  doc: InventoryDocumentData;
  /** In the typed order, void ones too. */
  lines: InventoryDocumentLine[];
}

/** Null when there is no such document. */
export async function loadDocument(id: string, withRates: boolean): Promise<LoadedDocument | null> {
  const [docs, lines] = await Promise.all([
    rowsOf<InventoryDocumentData>(supabase.from("inventory_documents").select(DOCUMENT_COLUMNS).eq("id", id)),
    fetchAllPages<InventoryDocumentLine>(
      "inventory_entries",
      withRates ? `${LINE_COLUMNS}, rate` : LINE_COLUMNS,
      ["created_at", "id"],
      (q) => q.eq("document_id", id),
    ),
  ]);
  return docs[0] ? { doc: docs[0], lines } : null;
}

/** Marks the lines that were voided together with their document. Only these come back when it is restored. */
export const DOCUMENT_VOIDED = "Document voided:";
