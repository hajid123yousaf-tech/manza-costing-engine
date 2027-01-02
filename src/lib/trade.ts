import { cached, clearCache, rowsOf } from "./dataCache";
import type { NamedItem } from "./inventory";
import { fmtAmt, num, round2 } from "./ledgers";
import { fetchAllPages } from "./ledgersData";
import { supabase } from "./supabase";

/** Imports and exports (tables: trade_parties, trade_shipments, trade_shipment_lines, trade_payments). */

export type TradeDirection = "export" | "import";
export type TradeStatus = "posted" | "void";

export const DIRECTIONS: Record<TradeDirection, { label: string; list: string; href: string; partyLabel: string }> = {
  export: { label: "Export", list: "Exports", href: "/trade/exports", partyLabel: "Customer" },
  import: { label: "Import", list: "Imports", href: "/trade/imports", partyLabel: "Supplier" },
};

export const STAGES: Record<TradeDirection, readonly string[]> = {
  export: ["draft", "booked", "shipped", "delivered", "closed"],
  import: ["ordered", "shipped", "arrived", "cleared", "received", "closed"],
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const stageLabel = (stage: string) => (stage === "shipped" ? "In transit" : capital(stage));

export const INCOTERMS = ["EXW", "FCA", "FOB", "CFR", "CIF", "CIP", "DAP", "DDP"] as const;
export const CURRENCIES = ["USD", "EUR", "GBP", "AED", "CNY", "PKR"] as const;

export type TransportMode = "sea" | "air" | "road" | "courier";
export const TRANSPORT_MODES: readonly TransportMode[] = ["sea", "air", "road", "courier"];
export const modeText = (mode: string) => capital(mode);

export type PartyType = "customer" | "supplier" | "both";
export const PARTY_TYPES: readonly { value: PartyType; label: string }[] = [
  { value: "customer", label: "Customer" },
  { value: "supplier", label: "Supplier" },
  { value: "both", label: "Customer and supplier" },
];
export const partyTypeLabel = (t: PartyType) => PARTY_TYPES.find((x) => x.value === t)?.label ?? t;

/* ---------- Payment terms ---------- */

export type DueBasis = "invoice_date" | "shipment_date" | "bl_date" | "arrival_date" | "none";
export const DUE_BASES: readonly { value: DueBasis; label: string }[] = [
  { value: "invoice_date", label: "Invoice date" },
  { value: "shipment_date", label: "Shipment date" },
  { value: "bl_date", label: "BL date" },
  { value: "arrival_date", label: "Arrival date" },
  { value: "none", label: "None (type the due date)" },
];

export const PAYMENT_TERMS: readonly { label: string; basis: DueBasis; days: number }[] = [
  { label: "Advance", basis: "invoice_date", days: 0 },
  { label: "LC at sight", basis: "bl_date", days: 0 },
  ...[30, 45, 60, 90].map((days) => ({ label: `${days} days from invoice date`, basis: "invoice_date" as const, days })),
  ...[30, 60, 90].map((days) => ({ label: `${days} days from BL date`, basis: "bl_date" as const, days })),
  { label: "On arrival", basis: "arrival_date", days: 0 },
];

/* ---------- Dates ---------- */

/** Today in Pakistan, whatever the time zone of the computer. */
export const karachiToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** A full date from the year 2000 or later. */
export const isDate = (iso: string) => iso.length === 10 && iso >= "2000-01-01";

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);
export const addDays = (iso: string, days: number) => new Date(utc(iso) + days * DAY_MS).toISOString().slice(0, 10);

interface DueDateFields {
  due_basis: DueBasis;
  payment_days: number;
  invoice_date: string | null;
  shipment_date: string | null;
  bl_date: string | null;
  delivery_date: string | null;
  due_date: string | null;
}

/** The due date the database will set. */
export function dueDateOf(s: DueDateFields): string | null {
  if (s.due_basis === "none") return s.due_date || null;
  const base = { invoice_date: s.invoice_date, shipment_date: s.shipment_date, bl_date: s.bl_date, arrival_date: s.delivery_date }[s.due_basis];
  // A year of five digits can be typed in a date field. It has no due date, and the form refuses it.
  return base && isDate(base) ? addDays(base, s.payment_days) : null;
}

/* ---------- Records ---------- */

export interface TradeParty {
  id: string;
  name: string;
  party_type: PartyType;
  country: string | null;
  city: string | null;
  address: string | null;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  tax_id: string | null;
  default_currency: string;
  default_terms: string | null;
  notes: string | null;
  is_active: boolean;
}

/** What the lists and the overview read. */
export interface ShipmentRow {
  id: string;
  /** The invoice number, typed by the user. Older shipments have an EX or IM number. */
  shipment_no: string;
  direction: TradeDirection;
  party_id: string | null;
  party_name: string | null;
  stage: string;
  shipment_date: string | null;
  eta_date: string | null;
  invoice_no: string | null;
  invoice_date: string | null;
  gd_no: string | null;
  bl_no: string | null;
  container_no: string | null;
  po_no: string | null;
  currency: string;
  invoice_amount: number;
  /** The posted payments and adjustments together. */
  amount_paid: number;
  due_basis: DueBasis;
  due_date: string | null;
  status: TradeStatus;
  created_by_email: string | null;
  created_at: string;
  /** Only to count the files. */
  trade_files: { id: string }[];
}

export interface Shipment extends ShipmentRow {
  /** The inventory document while the shipment is posted to inventory. */
  inventory_doc_id: string | null;
  inventory_posted_at: string | null;
  /** Every document this shipment ever posted. Empty without access to gate passes. */
  inventory_documents: { id: string; doc_no: string }[];
  order_id: string | null;
  delivery_date: string | null;
  incoterm: string | null;
  country: string | null;
  port_of_loading: string | null;
  port_of_discharge: string | null;
  transport_mode: TransportMode;
  vessel: string | null;
  bl_date: string | null;
  seal_no: string | null;
  marks: string | null;
  gd_date: string | null;
  lc_no: string | null;
  exchange_rate: number;
  freight: number;
  insurance: number;
  customs_duty: number;
  clearing_charges: number;
  other_charges: number;
  total_cartons: number;
  total_net_weight: number;
  total_gross_weight: number;
  total_cbm: number;
  payment_terms: string | null;
  payment_days: number;
  bank_details: string | null;
  remarks: string | null;
  void_reason: string | null;
  voided_by_email: string | null;
  voided_at: string | null;
  trade_parties: Pick<TradeParty, "name" | "address" | "city" | "country" | "tax_id"> | null;
  /** Null without access to Orders. */
  orders: { order_no: string } | null;
}

export interface ShipmentLine {
  id: string;
  item_id: string | null;
  /** Null without a linked item, or without access to inventory items. */
  inventory_items: NamedItem | null;
  line_no: number;
  description: string;
  hs_code: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  amount: number;
  cartons: number;
  net_weight: number;
  gross_weight: number;
  cbm: number;
  pack_detail: string | null;
}

export type PaymentType = "payment" | "adjustment";
export const paymentTypeLabel = (t: PaymentType) => (t === "adjustment" ? "Adjustment" : "Payment");

export const PAYMENT_METHODS = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
  { value: "lc", label: "LC" },
  { value: "other", label: "Other" },
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];
/** Blank when no method was given. */
export const methodLabel = (method: string | null) => PAYMENT_METHODS.find((m) => m.value === method)?.label ?? method ?? "";

export interface TradePayment {
  id: string;
  entry_type: PaymentType;
  method: PaymentMethod | null;
  payment_date: string;
  amount: number;
  reference: string | null;
  note: string | null;
  status: TradeStatus;
  void_reason: string | null;
  created_by_email: string | null;
  voided_by_email: string | null;
  voided_at: string | null;
}

export const FILE_TYPES = [
  { value: "commercial_invoice", label: "Commercial invoice" },
  { value: "packing_list", label: "Packing list" },
  { value: "bill_of_lading", label: "Bill of lading" },
  { value: "gd", label: "GD" },
  { value: "lc", label: "LC" },
  { value: "certificate_of_origin", label: "Certificate of origin" },
  { value: "insurance", label: "Insurance" },
  { value: "inspection", label: "Inspection" },
  { value: "purchase_order", label: "Purchase order" },
  { value: "other", label: "Other documents" },
] as const;
export type FileType = (typeof FILE_TYPES)[number]["value"];

export interface TradeFile {
  id: string;
  doc_type: FileType;
  doc_no: string | null;
  doc_date: string | null;
  file_path: string | null;
  file_name: string | null;
  note: string | null;
  created_by_email: string | null;
  created_at: string;
}

/* ---------- Calculations ---------- */

export type PaymentState = "unpaid" | "partial" | "paid" | "overdue";

export interface PaymentInfo {
  balance: number;
  /** Null for a void shipment: it never counts. */
  state: PaymentState | null;
  /** Days until the due date, negative once it has passed. Null without a due date. */
  daysLeft: number | null;
}

/** The one place where the balance and the payment status are worked out. */
export function paymentInfo(
  s: Pick<ShipmentRow, "invoice_amount" | "amount_paid" | "due_date" | "status">,
  today: string = karachiToday(),
): PaymentInfo {
  const balance = round2(num(s.invoice_amount) - num(s.amount_paid));
  const daysLeft = s.due_date ? daysBetween(today, s.due_date) : null;
  if (s.status === "void") return { balance, state: null, daysLeft };
  if (balance <= 0) return { balance, state: "paid", daysLeft };
  if (daysLeft !== null && daysLeft < 0) return { balance, state: "overdue", daysLeft };
  return { balance, state: num(s.amount_paid) > 0 ? "partial" : "unpaid", daysLeft };
}

/** The posted payments and adjustments apart. Together they are amount_paid. */
export function paymentSplit(payments: TradePayment[]) {
  const sum = (type: PaymentType) =>
    round2(payments.filter((p) => p.status === "posted" && p.entry_type === type).reduce((n, p) => n + num(p.amount), 0));
  return { received: sum("payment"), adjustments: sum("adjustment") };
}
/** The money itself, without adjustments. */
export const receivedLabel = (direction: TradeDirection) => (direction === "export" ? "Received" : "Payments made");

/** The due date was typed by hand, so it no longer follows from the payment terms. */
export const isExtended = (s: Pick<ShipmentRow, "due_basis" | "due_date">) => s.due_basis === "none" && !!s.due_date;

export const daysText = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

export const COSTS = [
  { key: "freight", label: "Freight" },
  { key: "insurance", label: "Insurance" },
  { key: "customs_duty", label: "Customs duty" },
  { key: "clearing_charges", label: "Clearing charges" },
  { key: "other_charges", label: "Other charges" },
] as const;
export type CostKey = (typeof COSTS)[number]["key"];

/** What an import cost in PKR once it is here. */
export function landedCost(s: Record<CostKey | "invoice_amount" | "exchange_rate", number | string>) {
  const goods = round2(num(s.invoice_amount) * num(s.exchange_rate));
  const costs = round2(COSTS.reduce((sum, c) => sum + num(s[c.key]), 0));
  return { goods, costs, total: round2(goods + costs) };
}

/**
 * The PKR cost of one unit of each linked line of an import, as the database works it out when posting to inventory:
 * the costs are shared over the linked lines only, in proportion to their value.
 */
export function landedRates(
  s: Record<CostKey | "exchange_rate", number>,
  lines: Pick<ShipmentLine, "id" | "item_id" | "quantity" | "unit_price">[],
): Map<string, number> {
  const linked = lines.filter((l) => l.item_id);
  const goods = linked.reduce((sum, l) => sum + num(l.quantity) * num(l.unit_price) * num(s.exchange_rate), 0);
  const costs = COSTS.reduce((sum, c) => sum + num(s[c.key]), 0);
  const share = goods > 0 ? costs / goods : 0;
  return new Map(linked.map((l) => [l.id, num(l.unit_price) * num(s.exchange_rate) * (1 + share)]));
}

export type LineNumbers = Record<"quantity" | "unit_price" | "cartons" | "net_weight" | "gross_weight" | "cbm", number | string>;

export const lineAmount = (l: Pick<LineNumbers, "quantity" | "unit_price">) => round2(num(l.quantity) * num(l.unit_price));

export function lineTotals(lines: LineNumbers[]) {
  const sum = (key: keyof LineNumbers) => Math.round(lines.reduce((s, l) => s + num(l[key]), 0) * 10_000) / 10_000;
  return {
    quantity: sum("quantity"),
    amount: round2(lines.reduce((s, l) => s + lineAmount(l), 0)),
    cartons: sum("cartons"),
    net_weight: sum("net_weight"),
    gross_weight: sum("gross_weight"),
    cbm: sum("cbm"),
  };
}

/** The unit of every line, or null when they differ: such quantities cannot be added together. */
export function commonUnit(lines: { unit: string }[]): string | null {
  const units = new Set(lines.map((l) => l.unit.trim().toLowerCase()));
  return units.size === 1 ? lines[0].unit : null;
}

/** Sums by currency, in the order of CURRENCIES. */
export function byCurrency<T extends { currency: string }>(rows: T[], amount: (row: T) => number): { currency: string; amount: number }[] {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.currency, (sums.get(r.currency) ?? 0) + amount(r));
  const place = (c: string) => {
    const i = (CURRENCIES as readonly string[]).indexOf(c);
    return i < 0 ? CURRENCIES.length : i;
  };
  return [...sums].map(([currency, n]) => ({ currency, amount: round2(n) })).sort((a, b) => place(a.currency) - place(b.currency));
}

export type PaidRow = { s: ShipmentRow; pay: PaymentInfo };
export type Sums = { currency: string; amount: number }[];

export const balancesOf = (rows: PaidRow[]): Sums =>
  byCurrency(
    rows.map(({ s, pay }) => ({ currency: s.currency, balance: pay.balance })),
    (r) => r.balance,
  );
export const invoicedOf = (rows: PaidRow[]): Sums => byCurrency(rows.map(({ s }) => s), (s) => s.invoice_amount);

/** The figures of the Trade overview and the Home page. Void shipments never count. */
export function tradeSummary(shipments: ShipmentRow[]) {
  const today = karachiToday();
  const all: PaidRow[] = shipments.map((s) => ({ s, pay: paymentInfo(s, today) }));
  const posted = all.filter(({ s }) => s.status === "posted");
  const exports = posted.filter(({ s }) => s.direction === "export");
  const imports = posted.filter(({ s }) => s.direction === "import");
  const open = (rows: PaidRow[]) => rows.filter(({ pay }) => pay.balance > 0);
  return {
    all,
    posted,
    receivable: open(exports),
    overdue: exports.filter(({ pay }) => pay.state === "overdue"),
    dueSoon: open(exports).filter(({ pay }) => pay.daysLeft !== null && pay.daysLeft >= 0 && pay.daysLeft <= 7),
    inTransit: exports.filter(({ s }) => s.stage === "shipped"),
    payable: open(imports),
    importsOverdue: imports.filter(({ pay }) => pay.state === "overdue"),
    arriving: imports.filter(
      ({ s }) => (s.stage === "ordered" || s.stage === "shipped") && !!s.eta_date && s.eta_date >= today && s.eta_date <= addDays(today, 14),
    ),
  };
}

/** Days past the due date. */
export const AGE_BUCKETS = [
  { label: "1 to 30", from: 1, to: 30 },
  { label: "31 to 60", from: 31, to: 60 },
  { label: "61 to 90", from: 61, to: 90 },
  { label: "Over 90", from: 91, to: Infinity },
] as const;

export interface OverdueRow extends PaidRow {
  /** Days past the due date. */
  days: number;
  /** The place in AGE_BUCKETS. */
  bucket: number;
}

/** The overdue shipments of tradeSummary with their age, the oldest first. */
export const overdueRows = (overdue: PaidRow[]): OverdueRow[] =>
  overdue
    .map((r) => {
      const days = -(r.pay.daysLeft ?? 0);
      return { ...r, days, bucket: AGE_BUCKETS.findIndex((b) => days >= b.from && days <= b.to) };
    })
    .sort((a, b) => b.days - a.days);

/** The overdue balances of each currency, in total and by age. */
export function overdueAgeing(rows: OverdueRow[]) {
  const buckets = AGE_BUCKETS.map((_, i) => balancesOf(rows.filter((r) => r.bucket === i)));
  return balancesOf(rows).map((total) => ({
    ...total,
    buckets: buckets.map((sums) => sums.find((x) => x.currency === total.currency)?.amount ?? 0),
  }));
}

/** "INV-7, Buyer Ltd, balance USD 1,200.00, 12 days overdue" */
export const overdueText = ({ s, pay, days }: OverdueRow) =>
  [s.shipment_no, s.party_name, `balance ${s.currency} ${fmtAmt(pay.balance)}`, `${daysText(days)} overdue`].filter(Boolean).join(", ");

/* ---------- Loading ---------- */

/* Cached for 60 seconds: call these after every write. */
export const clearShipments = () => clearCache("trade_shipments");
export const clearParties = () => clearCache("trade_parties");

export const PARTY_COLUMNS =
  "id, name, party_type, country, city, address, contact_person, phone, email, tax_id, default_currency, default_terms, notes, is_active";

/** Every party by name, inactive ones too. */
export const loadParties = () =>
  cached("trade_parties:all", () =>
    fetchAllPages<TradeParty>("trade_parties", PARTY_COLUMNS, ["name", "id"]),
  );

const ROW_COLUMNS =
  "id, shipment_no, direction, party_id, party_name, stage, shipment_date, eta_date, invoice_no, invoice_date, gd_no, bl_no, container_no, po_no, " +
  "currency, invoice_amount, amount_paid, due_basis, due_date, status, created_by_email, created_at, trade_files(id)";

/** Every shipment, void ones too, newest first. */
export const loadShipments = () =>
  cached("trade_shipments:all", async () =>
    (await fetchAllPages<ShipmentRow>("trade_shipments", ROW_COLUMNS, ["created_at", "id"]))
      .map((s) => ({ ...s, invoice_amount: num(s.invoice_amount), amount_paid: num(s.amount_paid) }))
      .reverse(),
  );

const SHIPMENT_COLUMNS =
  `${ROW_COLUMNS}, order_id, delivery_date, incoterm, country, port_of_loading, port_of_discharge, transport_mode, vessel, bl_date, ` +
  "seal_no, marks, gd_date, lc_no, exchange_rate, freight, insurance, customs_duty, clearing_charges, other_charges, " +
  "total_cartons, total_net_weight, total_gross_weight, total_cbm, payment_terms, payment_days, bank_details, remarks, " +
  "void_reason, voided_by_email, voided_at, inventory_doc_id, inventory_posted_at, " +
  "trade_parties(name, address, city, country, tax_id), orders(order_no), inventory_documents(id, doc_no)";

export interface LoadedShipment {
  shipment: Shipment;
  lines: ShipmentLine[];
  /** Newest first, void ones too. */
  payments: TradePayment[];
  /** Oldest first. */
  files: TradeFile[];
}

/** Null when there is no such shipment. */
export async function loadShipment(id: string): Promise<LoadedShipment | null> {
  const [shipments, lines, payments, files] = await Promise.all([
    rowsOf<Shipment>(supabase.from("trade_shipments").select(SHIPMENT_COLUMNS).eq("id", id)),
    fetchAllPages<ShipmentLine>(
      "trade_shipment_lines",
      "id, line_no, item_id, description, hs_code, quantity, unit, unit_price, amount, cartons, net_weight, gross_weight, cbm, pack_detail, " +
        "inventory_items(id, name, unit, category, sub_type)",
      ["line_no", "id"],
      (q) => q.eq("shipment_id", id),
    ),
    fetchAllPages<TradePayment>(
      "trade_payments",
      "id, entry_type, method, payment_date, amount, reference, note, status, void_reason, created_by_email, voided_by_email, voided_at",
      ["payment_date", "created_at", "id"],
      (q) => q.eq("shipment_id", id),
    ),
    fetchAllPages<TradeFile>(
      "trade_files",
      "id, doc_type, doc_no, doc_date, file_path, file_name, note, created_by_email, created_at",
      ["created_at", "id"],
      (q) => q.eq("shipment_id", id),
    ),
  ]);
  return shipments[0] ? { shipment: shipments[0], lines, payments: payments.reverse(), files } : null;
}

/** The database refused a number that another posted shipment of the same direction has. */
export const isNumberTaken = (e: unknown) => e instanceof Error && e.message.includes("uq_trade_shipment_no");
export const NUMBER_TAKEN = "This number is already used by another shipment";

export const errorText = (e: unknown, fallback: string) =>
  (isNumberTaken(e) ? NUMBER_TAKEN : (e instanceof Error && e.message) || fallback).replace(/\.?$/, ".");
