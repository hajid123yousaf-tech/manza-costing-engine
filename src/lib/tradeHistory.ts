import { dateLabel, fmtAmt, num } from "./ledgers";
import { fetchAllPages } from "./ledgersData";
import { DUE_BASES, methodLabel, modeText, paymentTypeLabel, stageLabel } from "./trade";

type Table = "trade_shipments" | "trade_shipment_lines" | "trade_payments";
type Snapshot = Record<string, unknown>;

interface AuditRow {
  id: string;
  table_name: Table;
  action: "create" | "update" | "void" | "restore" | "delete";
  old_data: Snapshot | null;
  new_data: Snapshot | null;
  user_email: string | null;
  changed_at: string;
}

export interface HistoryEntry {
  id: string;
  title: string;
  user: string;
  at: string;
  reason: string | null;
  /** "Field: old to new", split for styling. */
  changes: { field: string; from: string; to: string }[];
}

export interface TradeHistory {
  /** Newest first. */
  entries: HistoryEntry[];
  /** The last time someone changed the shipment or its lines after creating it. */
  lastEdit: { user: string; at: string } | null;
}

/** The fields worth showing. Internal ids, stamps and the totals the database fills are left out. */
const FIELDS: Record<Table, Record<string, string>> = {
  trade_shipments: {
    shipment_no: "Invoice no",
    party_name: "Party",
    stage: "Stage",
    shipment_date: "Shipment date",
    eta_date: "ETA",
    delivery_date: "Delivery or arrival date",
    incoterm: "Incoterm",
    country: "Country",
    port_of_loading: "Port of loading",
    port_of_discharge: "Port of discharge",
    transport_mode: "Transport mode",
    vessel: "Vessel",
    bl_no: "BL no",
    bl_date: "BL date",
    container_no: "Container no",
    seal_no: "Seal no",
    marks: "Shipping marks",
    gd_no: "GD no",
    gd_date: "GD date",
    lc_no: "LC no",
    po_no: "PO no",
    invoice_no: "Invoice no",
    invoice_date: "Invoice date",
    currency: "Currency",
    exchange_rate: "Exchange rate",
    freight: "Freight",
    insurance: "Insurance",
    customs_duty: "Customs duty",
    clearing_charges: "Clearing charges",
    other_charges: "Other charges",
    payment_terms: "Payment terms",
    due_basis: "Due basis",
    payment_days: "Payment days",
    due_date: "Due date",
    bank_details: "Bank details",
    remarks: "Remarks",
    order_id: "Linked order",
    inventory_posted_at: "Posted to inventory",
  },
  trade_shipment_lines: {
    item_id: "Inventory item",
    description: "Description",
    hs_code: "HS code",
    quantity: "Quantity",
    unit: "Unit",
    unit_price: "Unit price",
    cartons: "Cartons",
    net_weight: "Net weight",
    gross_weight: "Gross weight",
    cbm: "CBM",
    pack_detail: "Pack detail",
  },
  trade_payments: { entry_type: "Type", payment_date: "Date", amount: "Amount", method: "Method", reference: "Reference", note: "Note" },
};

const ACTIONS = { create: "created", update: "edited", void: "voided", restore: "restored", delete: "removed" };

function valueText(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "blank";
  const text = String(v);
  if (field.endsWith("_date")) return dateLabel(text);
  if (field === "stage") return stageLabel(text);
  if (field === "transport_mode") return modeText(text);
  if (field === "due_basis") return DUE_BASES.find((b) => b.value === text)?.label ?? text;
  if (field === "entry_type") return paymentTypeLabel(text === "adjustment" ? "adjustment" : "payment");
  if (field === "method") return methodLabel(text);
  if (field === "order_id") return "an order";
  if (field === "item_id") return "an item";
  if (field === "inventory_posted_at") return dateLabel(text.slice(0, 10));
  return text;
}

function titleOf(r: AuditRow): string {
  const row = r.new_data ?? r.old_data ?? {};
  const what =
    r.table_name === "trade_shipments"
      ? `Shipment ${String(row.shipment_no ?? "")}`
      : r.table_name === "trade_payments"
        ? `${paymentTypeLabel(row.entry_type === "adjustment" ? "adjustment" : "payment")} of ${fmtAmt(num(row.amount))}`
        : `Line "${String(row.description ?? "")}"`;
  return `${what} ${ACTIONS[r.action] ?? r.action}`;
}

function changesOf(r: AuditRow): HistoryEntry["changes"] {
  if (r.action !== "update") return [];
  const before = r.old_data ?? {};
  const after = r.new_data ?? {};
  const changed = (f: string) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null);
  return Object.entries(FIELDS[r.table_name])
    // The invoice no is saved in two columns. One line is enough.
    .filter(([f]) => changed(f) && !(f === "invoice_no" && changed("shipment_no")))
    .map(([f, field]) => ({ field, from: valueText(f, before[f]), to: f === "item_id" && before[f] && after[f] ? "another item" : valueText(f, after[f]) }));
}

/** The history of a shipment with its lines (removed ones too) and payments. */
export async function loadTradeHistory(shipmentId: string): Promise<TradeHistory> {
  const rows = await fetchAllPages<AuditRow>(
    "trade_audit_log",
    "id, table_name, action, old_data, new_data, user_email, changed_at",
    ["changed_at", "id"],
    (q) =>
      q
        .in("table_name", Object.keys(FIELDS))
        .or(`record_id.eq.${shipmentId},new_data->>shipment_id.eq.${shipmentId},old_data->>shipment_id.eq.${shipmentId}`),
  );
  // The database updates the shipment after every line and payment, only to refresh its totals. Those are not edits.
  const shown = rows.map((r) => ({ r, changes: changesOf(r) })).filter(({ r, changes }) => r.action !== "update" || changes.length > 0);
  // The first lines are saved together with the shipment, in one go. Lines added later are an edit.
  const firstLines = shown.find(({ r }) => r.table_name === "trade_shipment_lines" && r.action === "create")?.r.changed_at;
  const edits = shown.filter(
    ({ r, changes }) =>
      (r.table_name === "trade_shipments" && r.action === "update" && changes.some((c) => c.field !== FIELDS.trade_shipments.inventory_posted_at)) ||
      (r.table_name === "trade_shipment_lines" && !(r.action === "create" && r.changed_at === firstLines)),
  );
  const last = edits[edits.length - 1]?.r;
  return {
    entries: shown
      .map(({ r, changes }) => ({
        id: r.id,
        title: titleOf(r),
        user: r.user_email || "unknown user",
        at: r.changed_at,
        reason: r.action === "void" && r.new_data?.void_reason ? String(r.new_data.void_reason) : null,
        changes,
      }))
      .reverse(),
    lastEdit: last ? { user: last.user_email || "unknown user", at: last.changed_at } : null,
  };
}
