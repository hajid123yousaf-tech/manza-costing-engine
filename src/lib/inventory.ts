/** Standalone stock register (tables: inventory_items, inventory_entries, inventory_documents). */
import { cached } from "./dataCache";
import { formatNumber } from "./format";
import { num, round2 } from "./ledgers";
import { fetchAllPages } from "./ledgersData";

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

export const DOC_TYPES: Record<DocType, { label: string; title: string; reason: string }> = {
  gatepass: { label: "Gatepass", title: "GATEPASS", reason: "Gatepass" },
  utilization: { label: "Utilization", title: "MATERIAL UTILIZATION", reason: "Utilization" },
};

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

export interface StockEntry {
  item_id: string;
  direction: Direction;
  quantity: number;
  rate: number | null;
}

export interface Stock {
  onHand: number;
  /** Rate of the latest 'in' entry that has one. */
  lastRate: number | null;
  averageRate: number;
  value: number;
}

export type StockItem = InventoryItem & Stock;

export const ITEM_COLUMNS = "id, name, category, unit, opening_qty, opening_rate, min_level, is_active, sub_type";

export const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? c;
export const subTypeLabel = (i: Pick<InventoryItem, "category" | "sub_type">) =>
  i.sub_type ? (SUB_TYPES[i.category]?.find((x) => x.value === i.sub_type)?.label ?? i.sub_type) : null;
export const qtyText = (n: number) => formatNumber(n, 3);
/** Clears floating point noise from summed quantities. */
export const roundQty = (n: number) => Math.round(n * 1000) / 1000;
export const amountOf = (quantity: number | string, rate: number | string | null) => round2(num(quantity) * num(rate));
export const isLow = (i: StockItem) => i.min_level !== null && i.onHand <= i.min_level;

export function cleanItem<T extends InventoryItem>(i: T): T {
  return {
    ...i,
    opening_qty: num(i.opening_qty),
    opening_rate: num(i.opening_rate),
    min_level: i.min_level === null ? null : num(i.min_level),
  };
}

/** `entries` must be this item's posted entries, oldest first. */
export function computeStock(item: Pick<InventoryItem, "opening_qty" | "opening_rate">, entries: Omit<StockEntry, "item_id">[]): Stock {
  let received = item.opening_qty;
  let receivedValue = item.opening_qty * item.opening_rate;
  let issued = 0;
  let lastRate: number | null = null;
  for (const e of entries) {
    const quantity = num(e.quantity);
    if (e.direction === "out") {
      issued += quantity;
      continue;
    }
    received += quantity;
    receivedValue += quantity * num(e.rate);
    if (e.rate !== null) lastRate = num(e.rate);
  }
  const onHand = roundQty(received - issued);
  const averageRate = received > 0 ? receivedValue / received : 0;
  return { onHand, lastRate, averageRate, value: round2(onHand * averageRate) };
}

/* Cached for 60 seconds: clear "inventory_items" or "inventory_entries" after writing to one. */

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
      "item_id, direction, quantity, rate",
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
    .map((item) => ({ ...item, ...computeStock(item, byItem.get(item.id) ?? []) }));
}
