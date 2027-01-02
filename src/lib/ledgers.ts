/**
 * Ledgers module — types, period helpers and the pure accounting logic shared
 * by every ledger page, print view and Excel export, so all of them agree.
 *
 * Sign convention used internally everywhere: a positive balance is Dr, a
 * negative balance is Cr. Void vouchers are never counted in any balance.
 */
import { dateLabel, todayIso } from "./attendanceSalary";

/* ---------- Row types (mirror the ledger_* tables) ---------- */

export type VoucherType =
  | "purchase_bill"
  | "supplier_payment"
  | "supplier_debit_note"
  | "expense"
  | "receipt"
  | "transfer";

export type PaymentMode = "cash" | "bank";
export type VoucherStatus = "posted" | "void";
export type BalanceSide = "cr" | "dr";

export interface LedgerSupplier {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  address: string | null;
  ntn: string | null;
  category: string | null;
  currency: string;
  opening_balance: number;
  opening_balance_side: BalanceSide;
  opening_date: string | null;
  notes: string | null;
  is_active: boolean;
}

export interface LedgerBankAccount {
  id: string;
  name: string;
  bank_name: string | null;
  account_number: string | null;
  currency: string;
  opening_balance: number;
  opening_date: string | null;
  is_active: boolean;
}

export interface LedgerSettings {
  id: number;
  cash_opening_balance: number;
  cash_opening_date: string | null;
}

export interface LedgerExpenseCategory {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface LedgerVoucher {
  id: string;
  voucher_no: string | null;
  voucher_type: VoucherType;
  voucher_date: string;
  supplier_id: string | null;
  expense_category_id: string | null;
  /** Expense vouchers only — a salary payment to this employee. */
  employee_id: string | null;
  payment_mode: PaymentMode | null;
  bank_account_id: string | null;
  to_mode: PaymentMode | null;
  to_bank_account_id: string | null;
  amount: number;
  currency: string;
  exchange_rate: number;
  /** Generated column — read only. */
  amount_pkr: number;
  description: string | null;
  reference_no: string | null;
  due_date: string | null;
  status: VoucherStatus;
  void_reason: string | null;
  created_at: string;
  /** Filled by database triggers, like the two below: read only. */
  created_by_email: string | null;
  voided_by_email: string | null;
  voided_at: string | null;
}

export interface LedgerAuditEntry {
  id: string;
  voucher_id: string;
  action: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_at: string;
  user_email: string | null;
}

export interface ExchangeRate {
  currency_code: string;
  rate_to_pkr: number;
}

/* ---------- Voucher type metadata ---------- */

export const VOUCHER_TYPES: {
  value: VoucherType;
  code: string;
  label: string;
  hint: string;
}[] = [
  { value: "purchase_bill", code: "PB", label: "Purchase bill", hint: "A supplier's bill — increases what we owe." },
  { value: "supplier_payment", code: "SP", label: "Supplier payment", hint: "Cash or bank payment to a supplier." },
  { value: "supplier_debit_note", code: "DN", label: "Debit note", hint: "Return or claim against a supplier — reduces what we owe." },
  { value: "expense", code: "EX", label: "Expense", hint: "A business expense paid in cash or from a bank account." },
  { value: "receipt", code: "RC", label: "Other receipt", hint: "Money received that is not a customer payment." },
  { value: "transfer", code: "TR", label: "Transfer", hint: "Move money between cash and bank, or bank and bank." },
];

export const SUPPLIER_TYPES: VoucherType[] = [
  "purchase_bill",
  "supplier_payment",
  "supplier_debit_note",
];

export function voucherTypeMeta(t: VoucherType) {
  return VOUCHER_TYPES.find((v) => v.value === t) ?? VOUCHER_TYPES[0];
}

export function isSupplierType(t: VoucherType): boolean {
  return SUPPLIER_TYPES.includes(t);
}

/* ---------- Numbers ---------- */

export function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/** "1,234,567.00" — thousands separators, always 2 decimals. */
export function fmtAmt(n: number): string {
  return round2(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Signed (Dr-positive) balance → "12,000.00 Cr". Zero shows as "0.00". */
export function fmtBal(n: number): string {
  const r = round2(n);
  if (r === 0) return "0.00";
  return `${fmtAmt(Math.abs(r))} ${r > 0 ? "Dr" : "Cr"}`;
}

/* ---------- Periods ---------- */

export type PeriodPreset = "this_month" | "last_month" | "this_fy" | "custom" | "all";

export interface Period {
  preset: PeriodPreset;
  /** Inclusive ISO dates. null = unbounded. */
  from: string | null;
  to: string | null;
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function lastDay(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}

export function periodFor(preset: PeriodPreset, custom?: { from: string; to: string }): Period {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  switch (preset) {
    case "this_month":
      return { preset, from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)) };
    case "last_month": {
      const ly = m === 1 ? y - 1 : y;
      const lm = m === 1 ? 12 : m - 1;
      return { preset, from: iso(ly, lm, 1), to: iso(ly, lm, lastDay(ly, lm)) };
    }
    case "this_fy": {
      // Financial year runs 1 July to 30 June.
      const start = m >= 7 ? y : y - 1;
      return { preset, from: iso(start, 7, 1), to: iso(start + 1, 6, 30) };
    }
    case "all":
      return { preset, from: null, to: null };
    case "custom":
      return {
        preset,
        from: custom?.from || null,
        to: custom?.to || null,
      };
  }
}

export function periodLabel(p: Period): string {
  if (!p.from && !p.to) return "All dates";
  if (p.from && p.to) return `${dateLabel(p.from)} to ${dateLabel(p.to)}`;
  if (p.from) return `From ${dateLabel(p.from)}`;
  return `Up to ${dateLabel(p.to as string)}`;
}

export function inPeriod(date: string, p: Period): boolean {
  if (p.from && date < p.from) return false;
  if (p.to && date > p.to) return false;
  return true;
}

export { dateLabel, todayIso };

/** "Voided by a@b.com on 01 Jan 2027: reason" */
export function voidedText(r: { voided_by_email: string | null; voided_at?: string | null; void_reason: string | null }): string {
  const on = r.voided_at
    ? ` on ${new Date(r.voided_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}`
    : "";
  return `Voided by ${r.voided_by_email || "-"}${on}${r.void_reason ? `: ${r.void_reason}` : ""}`;
}

/* ---------- Lookups ---------- */

export interface Lookups {
  supplier: Map<string, LedgerSupplier>;
  bank: Map<string, LedgerBankAccount>;
  category: Map<string, LedgerExpenseCategory>;
  rate: Map<string, number>;
}

export function makeLookups(
  suppliers: LedgerSupplier[],
  banks: LedgerBankAccount[],
  categories: LedgerExpenseCategory[],
  rates: ExchangeRate[],
): Lookups {
  const rate = new Map<string, number>(rates.map((r) => [r.currency_code, num(r.rate_to_pkr)]));
  rate.set("PKR", 1);
  return {
    supplier: new Map(suppliers.map((s) => [s.id, s])),
    bank: new Map(banks.map((b) => [b.id, b])),
    category: new Map(categories.map((c) => [c.id, c])),
    rate,
  };
}

export function rateFor(L: Lookups, currency: string): number {
  return L.rate.get(currency) ?? 1;
}

export function bankLabel(L: Lookups, id: string | null): string {
  if (!id) return "Bank";
  const b = L.bank.get(id);
  return b ? b.name : "Bank";
}

export function modeLabel(L: Lookups, mode: PaymentMode | null, bankId: string | null): string {
  if (mode === "cash") return "Cash";
  if (mode === "bank") return bankLabel(L, bankId);
  return "—";
}

/** Readable "Particulars" text for any voucher, worded for the ledger it appears in. */
export function voucherParticulars(
  v: LedgerVoucher,
  L: Lookups,
  context: "supplier" | "book" | "general" = "general",
): string {
  const supplier = v.supplier_id ? (L.supplier.get(v.supplier_id)?.name ?? "Supplier") : "";
  let base: string;
  switch (v.voucher_type) {
    case "purchase_bill":
      base = context === "supplier" ? "Purchase bill" : `Purchase bill — ${supplier}`;
      break;
    case "supplier_payment":
      base =
        context === "supplier"
          ? `Payment (${modeLabel(L, v.payment_mode, v.bank_account_id)})`
          : context === "book"
            ? `Paid to ${supplier}`
            : `Payment to ${supplier} (${modeLabel(L, v.payment_mode, v.bank_account_id)})`;
      break;
    case "supplier_debit_note":
      base = context === "supplier" ? "Debit note" : `Debit note — ${supplier}`;
      break;
    case "expense": {
      const cat = v.expense_category_id
        ? (L.category.get(v.expense_category_id)?.name ?? "Expense")
        : "Expense";
      base = context === "book" ? `Expense: ${cat}` : cat;
      break;
    }
    case "receipt":
      base = context === "book" ? "Receipt" : `Receipt (${modeLabel(L, v.payment_mode, v.bank_account_id)})`;
      break;
    case "transfer":
      base = `Transfer ${modeLabel(L, v.payment_mode, v.bank_account_id)} → ${modeLabel(L, v.to_mode, v.to_bank_account_id)}`;
      break;
  }
  return v.description ? `${base} — ${v.description}` : base;
}

/** Opens the voucher form for this voucher; `back` is where Save / Cancel return to. */
export function voucherEditHref(id: string, back?: string): string {
  const q = new URLSearchParams({ edit: id });
  if (back) q.set("back", back);
  return `/ledgers/vouchers?${q.toString()}`;
}

/* ---------- Generic ledger builder ---------- */

export interface LedgerEntry {
  id: string;
  date: string;
  voucherNo: string;
  particulars: string;
  reference: string;
  debit: number;
  credit: number;
  /** Optional PKR equivalent (supplier ledger). */
  pkr?: number;
  sortKey: string;
  /** Where to go to edit the source entry (screen only). */
  editHref?: string;
}

export interface LedgerLine extends LedgerEntry {
  balance: number;
}

export interface LedgerResult {
  opening: number;
  lines: LedgerLine[];
  totalDebit: number;
  totalCredit: number;
  closing: number;
}

/**
 * Opening for the period = base opening + every entry dated before the
 * period start. Entries after the period end are ignored.
 */
export function buildLedger(base: number, entries: LedgerEntry[], p: Period): LedgerResult {
  const sorted = [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.sortKey.localeCompare(b.sortKey),
  );
  let opening = base;
  const lines: LedgerLine[] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  let running = 0;
  let started = false;
  for (const e of sorted) {
    if (p.from && e.date < p.from) {
      opening += e.debit - e.credit;
      continue;
    }
    if (p.to && e.date > p.to) continue;
    if (!started) {
      running = opening;
      started = true;
    }
    running += e.debit - e.credit;
    totalDebit += e.debit;
    totalCredit += e.credit;
    lines.push({ ...e, balance: running });
  }
  return {
    opening: round2(opening),
    lines,
    totalDebit: round2(totalDebit),
    totalCredit: round2(totalCredit),
    closing: round2(opening + totalDebit - totalCredit),
  };
}

function entryFrom(v: LedgerVoucher, particulars: string, debit: number, credit: number, pkr?: number): LedgerEntry {
  return {
    id: v.id,
    date: v.voucher_date,
    voucherNo: v.voucher_no ?? "—",
    particulars,
    reference: v.reference_no ?? "",
    debit,
    credit,
    editHref: voucherEditHref(v.id),
    pkr,
    sortKey: `${v.created_at}|${v.voucher_no ?? ""}`,
  };
}

const posted = (v: LedgerVoucher) => v.status === "posted";

/* ---------- Supplier ledger ---------- */

export function supplierOpening(s: LedgerSupplier): number {
  const ob = num(s.opening_balance);
  return s.opening_balance_side === "dr" ? ob : -ob;
}

/** PB = credit, SP = debit, DN = debit. Amounts in the supplier's currency. */
export function supplierEntries(s: LedgerSupplier, vouchers: LedgerVoucher[], L: Lookups): LedgerEntry[] {
  return vouchers
    .filter((v) => posted(v) && v.supplier_id === s.id && isSupplierType(v.voucher_type))
    .map((v) => {
      const amt = num(v.amount);
      const p = voucherParticulars(v, L, "supplier");
      return v.voucher_type === "purchase_bill"
        ? entryFrom(v, p, 0, amt, num(v.amount_pkr))
        : entryFrom(v, p, amt, 0, num(v.amount_pkr));
    });
}

export function supplierLedger(s: LedgerSupplier, entries: LedgerEntry[], p: Period): LedgerResult {
  return buildLedger(supplierOpening(s), entries, p);
}

/** Current (all-time) balance — supplier currency and PKR. Opening in a foreign currency uses today's rate. */
export function supplierBalance(s: LedgerSupplier, vouchers: LedgerVoucher[], L: Lookups) {
  let bal = supplierOpening(s);
  let pkr = supplierOpening(s) * rateFor(L, s.currency);
  for (const v of vouchers) {
    if (!posted(v) || v.supplier_id !== s.id || !isSupplierType(v.voucher_type)) continue;
    const sign = v.voucher_type === "purchase_bill" ? -1 : 1;
    bal += sign * num(v.amount);
    pkr += sign * num(v.amount_pkr);
  }
  return { balance: round2(bal), pkr: round2(pkr) };
}

/* ---------- Cash and bank books ---------- */

export function cashEntries(vouchers: LedgerVoucher[], L: Lookups): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const v of vouchers) {
    if (!posted(v)) continue;
    const amt = num(v.amount_pkr);
    const p = voucherParticulars(v, L, "book");
    const t = v.voucher_type;
    if (t === "receipt" && v.payment_mode === "cash") out.push(entryFrom(v, p, amt, 0));
    else if ((t === "supplier_payment" || t === "expense") && v.payment_mode === "cash")
      out.push(entryFrom(v, p, 0, amt));
    else if (t === "transfer") {
      // A cash → cash transfer would net to zero; still listed on both sides.
      if (v.to_mode === "cash") out.push(entryFrom(v, p, amt, 0));
      if (v.payment_mode === "cash") out.push({ ...entryFrom(v, p, 0, amt), sortKey: `${v.created_at}|out` });
    }
  }
  return out;
}

/**
 * PKR accounts use amount_pkr; a foreign-currency account uses the voucher
 * amount as entered (vouchers into such an account are expected to be in
 * that account's currency).
 */
function bankAmount(v: LedgerVoucher, account: LedgerBankAccount): number {
  return account.currency === "PKR" ? num(v.amount_pkr) : num(v.amount);
}

export function bankEntries(account: LedgerBankAccount, vouchers: LedgerVoucher[], L: Lookups): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const v of vouchers) {
    if (!posted(v)) continue;
    const amt = bankAmount(v, account);
    const p = voucherParticulars(v, L, "book");
    const t = v.voucher_type;
    const fromHere = v.payment_mode === "bank" && v.bank_account_id === account.id;
    const toHere = v.to_mode === "bank" && v.to_bank_account_id === account.id;
    if (t === "receipt" && fromHere) out.push(entryFrom(v, p, amt, 0));
    else if ((t === "supplier_payment" || t === "expense") && fromHere) out.push(entryFrom(v, p, 0, amt));
    else if (t === "transfer") {
      if (toHere) out.push(entryFrom(v, p, amt, 0));
      if (fromHere) out.push({ ...entryFrom(v, p, 0, amt), sortKey: `${v.created_at}|out` });
    }
  }
  return out;
}

export interface BookResult extends LedgerResult {
  /** The balance starts here; null = no date set, every voucher counts. */
  openingDate: string | null;
  /** Entries in the period dated before the opening date — listed, never counted. */
  beforeOpening: LedgerEntry[];
  /** The period reaches back to the opening date, so its opening row is the account's own opening balance. */
  startsAtOpening: boolean;
}

/** Cash / bank book: the opening balance plus only the entries dated on or after the opening date. */
function buildBook(base: number, openingDate: string | null, entries: LedgerEntry[], p: Period): BookResult {
  const early = openingDate ? entries.filter((e) => e.date < openingDate) : [];
  const counted = openingDate ? entries.filter((e) => e.date >= openingDate) : entries;
  return {
    ...buildLedger(base, counted, p),
    openingDate,
    beforeOpening: buildLedger(0, early, p).lines,
    startsAtOpening: !!openingDate && (!p.from || p.from <= openingDate),
  };
}

/** `entries` come from cashEntries. They do not depend on the period, so a page can keep them between filters. */
export function cashBook(settings: LedgerSettings | null, entries: LedgerEntry[], p: Period): BookResult {
  return buildBook(num(settings?.cash_opening_balance), settings?.cash_opening_date ?? null, entries, p);
}

/** `entries` come from bankEntries for the same account. */
export function bankBook(account: LedgerBankAccount, entries: LedgerEntry[], p: Period): BookResult {
  return buildBook(num(account.opening_balance), account.opening_date, entries, p);
}

export function cashBalance(settings: LedgerSettings | null, vouchers: LedgerVoucher[], L: Lookups): number {
  return cashBook(settings, cashEntries(vouchers, L), periodFor("all")).closing;
}

export function bankBalance(account: LedgerBankAccount, vouchers: LedgerVoucher[], L: Lookups): number {
  return bankBook(account, bankEntries(account, vouchers, L), periodFor("all")).closing;
}

/* ---------- Summary (Ledgers overview and Home) ---------- */

export function ledgerSummary(
  data: { suppliers: LedgerSupplier[]; banks: LedgerBankAccount[]; settings: LedgerSettings | null; vouchers: LedgerVoucher[] },
  L: Lookups,
) {
  const suppliers = data.suppliers.map((s) => ({ s, ...supplierBalance(s, data.vouchers, L) }));
  const banks = data.banks.map((b) => ({ b, balance: bankBalance(b, data.vouchers, L) }));
  const month = periodFor("this_month");
  const monthTotal = (type: VoucherType) =>
    data.vouchers
      .filter((v) => posted(v) && v.voucher_type === type && inPeriod(v.voucher_date, month))
      .reduce((sum, v) => sum + v.amount_pkr, 0);
  return {
    // Payable = suppliers we owe (Cr balance); Dr balances are advances, not netted in.
    payablePkr: suppliers.reduce((sum, x) => sum + (x.pkr < 0 ? -x.pkr : 0), 0),
    /** The five suppliers we owe most. */
    top: suppliers
      .filter((x) => x.pkr < 0)
      .sort((a, b) => a.pkr - b.pkr)
      .slice(0, 5),
    banks,
    bankTotalPkr: banks.reduce((sum, x) => sum + x.balance * rateFor(L, x.b.currency), 0),
    cash: cashBalance(data.settings, data.vouchers, L),
    monthExpenses: monthTotal("expense"),
    monthPayments: monthTotal("supplier_payment"),
  };
}

/* ---------- Expense ledger ---------- */

export function expenseEntries(vouchers: LedgerVoucher[], L: Lookups, categoryId: string | "all"): LedgerEntry[] {
  return vouchers
    .filter(
      (v) =>
        posted(v) &&
        v.voucher_type === "expense" &&
        (categoryId === "all" || v.expense_category_id === categoryId),
    )
    .map((v) => {
      const via = modeLabel(L, v.payment_mode, v.bank_account_id);
      return entryFrom(v, `${voucherParticulars(v, L, "general")} (${via})`, num(v.amount_pkr), 0);
    });
}

/* ---------- Supplier ageing (FIFO) ---------- */

/** "bill": age from the bill date. "due": age from due_date (bill date when blank), with a Not yet due bucket. */
export type AgeingMode = "bill" | "due";

export function ageingModeLabel(mode: AgeingMode): string {
  return mode === "due" ? "Aged from due date" : "Aged from bill date";
}

export interface AgeingRow {
  supplier: LedgerSupplier;
  /** Due-date mode only: outstanding amounts whose due date is today or later. */
  notDue: number;
  b0_30: number;
  b31_60: number;
  b61_90: number;
  b90: number;
  total: number;
  /** Payments/debit notes not covered by any bill (supplier owes us). */
  advance: number;
  /** PKR equivalents of the same buckets. */
  pkr: { notDue: number; b0_30: number; b31_60: number; b61_90: number; b90: number; total: number; advance: number };
}

function daysBetween(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/** One bill (or a Cr opening balance) after FIFO allocation. */
export interface AllocatedBill {
  /** Voucher id; "" for the opening balance. */
  id: string;
  date: string;
  dueDate: string | null;
  amount: number;
  /** Still unpaid after payments and debit notes are applied. */
  left: number;
  pkrPerUnit: number;
  key: string;
}

/**
 * FIFO core shared by the ageing reports and the bill status column.
 * Posted payments and debit notes dated on or before `asOf` (and a Dr opening
 * balance) form one pool that pays the oldest bills first; a Cr opening
 * balance counts as the oldest bill. Void vouchers are ignored. `unapplied`
 * is what is left of the pool — paid in advance, the supplier owes us.
 */
export function allocateSupplierBills(
  s: LedgerSupplier,
  vouchers: LedgerVoucher[],
  L: Lookups,
  asOf: string = todayIso(),
): { bills: AllocatedBill[]; unapplied: number; credits: number; creditsPkr: number } {
  const rate = rateFor(L, s.currency);
  const bills: AllocatedBill[] = [];
  let credits = 0;
  let creditsPkr = 0;

  const ob = num(s.opening_balance);
  if (ob > 0) {
    if (s.opening_balance_side === "cr")
      bills.push({
        id: "",
        date: s.opening_date ?? "1900-01-01",
        dueDate: null,
        amount: ob,
        left: ob,
        pkrPerUnit: rate,
        key: "",
      });
    else {
      credits += ob;
      creditsPkr += ob * rate;
    }
  }
  for (const v of vouchers) {
    if (!posted(v) || v.supplier_id !== s.id || v.voucher_date > asOf) continue;
    const amt = num(v.amount);
    if (v.voucher_type === "purchase_bill") {
      bills.push({
        id: v.id,
        date: v.voucher_date,
        dueDate: v.due_date,
        amount: amt,
        left: amt,
        pkrPerUnit: amt > 0 ? num(v.amount_pkr) / amt : rate,
        key: v.created_at,
      });
    } else if (v.voucher_type === "supplier_payment" || v.voucher_type === "supplier_debit_note") {
      credits += amt;
      creditsPkr += num(v.amount_pkr);
    }
  }
  bills.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));

  let pool = credits;
  for (const b of bills) {
    const applied = Math.min(pool, b.amount);
    pool -= applied;
    b.left = b.amount - applied;
  }
  return { bills, unapplied: pool, credits, creditsPkr };
}

/**
 * Payments and debit notes (and a Dr opening balance) are applied to the
 * oldest bills first (a Cr opening balance counts as the oldest bill). What
 * remains of each bill is bucketed by days since its bill date, or in "due"
 * mode by days overdue (due_date, falling back to the bill date).
 */
export function supplierAgeing(
  s: LedgerSupplier,
  vouchers: LedgerVoucher[],
  L: Lookups,
  asOf: string = todayIso(),
  mode: AgeingMode = "bill",
): AgeingRow {
  const { bills, unapplied, credits, creditsPkr } = allocateSupplierBills(s, vouchers, L, asOf);

  const row: AgeingRow = {
    supplier: s,
    notDue: 0,
    b0_30: 0,
    b31_60: 0,
    b61_90: 0,
    b90: 0,
    total: 0,
    advance: 0,
    pkr: { notDue: 0, b0_30: 0, b31_60: 0, b61_90: 0, b90: 0, total: 0, advance: 0 },
  };
  for (const b of bills) {
    const left = b.left;
    if (left <= 0.000001) continue;
    const ageFrom = mode === "due" && b.dueDate ? b.dueDate : b.date;
    const days = daysBetween(ageFrom, asOf);
    // Bill mode: 0–30 days old includes today. Due mode: due today or later is not yet due; overdue starts at 1 day.
    const key =
      mode === "due" && days <= 0
        ? "notDue"
        : days <= 30
          ? "b0_30"
          : days <= 60
            ? "b31_60"
            : days <= 90
              ? "b61_90"
              : "b90";
    row[key] += left;
    row.pkr[key] += left * b.pkrPerUnit;
  }
  row.advance = unapplied;
  row.pkr.advance = credits > 0 ? (unapplied / credits) * creditsPkr : 0;
  for (const k of ["notDue", "b0_30", "b31_60", "b61_90", "b90"] as const) {
    row[k] = round2(row[k]);
    row.pkr[k] = round2(row.pkr[k]);
  }
  row.total = round2(row.notDue + row.b0_30 + row.b31_60 + row.b61_90 + row.b90);
  row.pkr.total = round2(row.pkr.notDue + row.pkr.b0_30 + row.pkr.b31_60 + row.pkr.b61_90 + row.pkr.b90);
  row.advance = round2(row.advance);
  row.pkr.advance = round2(row.pkr.advance);
  return row;
}

/* ---------- Report tables (one shape for screen, print and Excel) ---------- */

export type Cell = string | number | null;

export interface ReportRow {
  cells: Cell[];
  /** "total" rows are bold; "void" rows are struck through. */
  kind?: "normal" | "total" | "void";
  href?: string;
  /** Screen-only edit link, shown as a pencil at the end of the row. */
  editHref?: string;
}

export interface ReportTable {
  title?: string;
  headers: string[];
  /** Per column: right-aligned numeric columns. */
  numeric: boolean[];
  rows: ReportRow[];
  /** Excel column widths (characters). */
  widths?: number[];
}

/** Standard ledger table: Date, Voucher No, Particulars, Reference, [PKR equiv.], Debit, Credit, Balance. */
export function ledgerTable(
  r: LedgerResult,
  opts: { pkrColumn?: boolean; title?: string; openingLabel?: string } = {},
): ReportTable {
  const pkr = !!opts.pkrColumn;
  const headers = ["Date", "Voucher No", "Particulars", "Reference"];
  if (pkr) headers.push("PKR equiv.");
  headers.push("Debit", "Credit", "Balance");
  const numeric = headers.map((_, i) => i >= 4);
  const blank = (n: number) => Array.from({ length: n }, () => null as Cell);
  const rows: ReportRow[] = [];

  rows.push({
    cells: [null, null, opts.openingLabel ?? "Opening Balance", null, ...(pkr ? [null] : []), null, null, fmtBal(r.opening)],
    kind: "total",
  });
  for (const l of r.lines) {
    rows.push({
      cells: [
        dateLabel(l.date),
        l.voucherNo,
        l.particulars,
        l.reference || "",
        ...(pkr ? [l.pkr ?? null] : []),
        l.debit ? l.debit : null,
        l.credit ? l.credit : null,
        fmtBal(l.balance),
      ],
      editHref: l.editHref,
    });
  }
  rows.push({
    cells: [null, null, "Period Total", null, ...(pkr ? [null] : []), r.totalDebit, r.totalCredit, null],
    kind: "total",
  });
  rows.push({
    cells: [null, null, "Closing Balance", null, ...blank(pkr ? 3 : 2), fmtBal(r.closing)],
    kind: "total",
  });
  return {
    title: opts.title,
    headers,
    numeric,
    rows,
    widths: pkr ? [13, 12, 40, 16, 15, 15, 15, 18] : [13, 12, 44, 16, 15, 15, 18],
  };
}

/**
 * ledgerTable for a cash / bank book. Entries dated before the opening date
 * come first, marked "Not counted"; the running balance starts at the opening
 * row below them, and the period totals leave them out.
 */
export function bookTable(r: BookResult): ReportTable {
  const table = ledgerTable(r, {
    openingLabel:
      r.openingDate && r.startsAtOpening ? `Opening Balance as of ${dateLabel(r.openingDate)}` : undefined,
  });
  const early: ReportRow[] = r.beforeOpening.map((e) => ({
    cells: [dateLabel(e.date), e.voucherNo, e.particulars, e.reference, e.debit || null, e.credit || null, "Not counted"],
    editHref: e.editHref,
  }));
  return { ...table, rows: [...early, ...table.rows] };
}

export function ageingTable(
  rows: AgeingRow[],
  opts: { title?: string; withSupplier?: boolean; mode?: AgeingMode } = {},
): ReportTable {
  const withSupplier = opts.withSupplier ?? true;
  const due = opts.mode === "due";
  const headers = [
    ...(withSupplier ? ["Supplier", "Currency"] : ["Currency"]),
    ...(due
      ? ["Not yet due", "1–30 days overdue", "31–60 days overdue", "61–90 days overdue", "Over 90 days overdue"]
      : ["0–30 days", "31–60 days", "61–90 days", "Over 90 days"]),
    "Total outstanding",
    "Advance (Dr)",
  ];
  const lead = withSupplier ? 2 : 1;
  const numeric = headers.map((_, i) => i >= lead);
  const out: ReportRow[] = rows.map((a) => ({
    cells: [
      ...(withSupplier ? [a.supplier.name] : []),
      a.supplier.currency,
      ...(due ? [a.notDue || null] : []),
      a.b0_30 || null,
      a.b31_60 || null,
      a.b61_90 || null,
      a.b90 || null,
      a.total,
      a.advance || null,
    ],
    href: withSupplier ? `/ledgers/suppliers/${a.supplier.id}` : undefined,
  }));
  if (withSupplier && rows.length > 0) {
    const sum = (k: keyof AgeingRow["pkr"]) => round2(rows.reduce((s, a) => s + a.pkr[k], 0));
    out.push({
      cells: [
        "Total (PKR equivalent)",
        "PKR",
        ...(due ? [sum("notDue")] : []),
        sum("b0_30"),
        sum("b31_60"),
        sum("b61_90"),
        sum("b90"),
        sum("total"),
        sum("advance"),
      ],
      kind: "total",
    });
  }
  const bucketWidths = due ? [14, 17, 17, 17, 19] : [15, 15, 15, 15];
  return {
    title: opts.title,
    headers,
    numeric,
    rows: out,
    widths: withSupplier ? [28, 9, ...bucketWidths, 18, 15] : [9, ...bucketWidths, 18, 15],
  };
}

/* ---------- Supplier payables ageing (Ledgers → Ageing) ---------- */

/**
 * One row per supplier: total still payable, then the unpaid amounts by age
 * from the bill date. Amounts in each supplier's currency; the grand total is
 * the PKR equivalent, as in the other supplier ageing tables.
 */
export function payablesAgeingTable(rows: AgeingRow[], opts: { title?: string } = {}): ReportTable {
  const headers = [
    "Supplier",
    "Currency",
    "Total payable",
    "Current (0–30)",
    "31–60 days",
    "61–90 days",
    "Over 90 days",
    "Advance paid (Dr)",
  ];
  const out: ReportRow[] = rows.map((a) => ({
    cells: [a.supplier.name, a.supplier.currency, a.total, a.b0_30 || null, a.b31_60 || null, a.b61_90 || null, a.b90 || null, a.advance || null],
    href: `/ledgers/suppliers/${a.supplier.id}`,
  }));
  if (rows.length > 0) {
    const sum = (k: keyof AgeingRow["pkr"]) => round2(rows.reduce((s, a) => s + a.pkr[k], 0));
    out.push({
      cells: ["Grand total (PKR equivalent)", "PKR", sum("total"), sum("b0_30"), sum("b31_60"), sum("b61_90"), sum("b90"), sum("advance")],
      kind: "total",
    });
  }
  return {
    title: opts.title,
    headers,
    numeric: headers.map((_, i) => i >= 2),
    rows: out,
    widths: [30, 9, 17, 16, 15, 15, 15, 17],
  };
}

/* ---------- Purchase bill payment status ---------- */

export type BillStatus = "Unpaid" | "Part paid" | "Paid";

/** Per purchase bill id: FIFO status and the amount still due, as of `asOf`. */
export function supplierBillStatus(
  s: LedgerSupplier,
  vouchers: LedgerVoucher[],
  L: Lookups,
  asOf: string = todayIso(),
): Map<string, { status: BillStatus; due: number }> {
  const out = new Map<string, { status: BillStatus; due: number }>();
  for (const b of allocateSupplierBills(s, vouchers, L, asOf).bills) {
    if (!b.id) continue;
    const due = round2(b.left);
    const status: BillStatus = due <= 0 ? "Paid" : due >= round2(b.amount) ? "Unpaid" : "Part paid";
    out.set(b.id, { status, due: Math.max(due, 0) });
  }
  return out;
}

/** Adds "Status" and "Amount due" columns to a supplier ledgerTable (purchase bill rows only). */
export function withBillStatusColumns(
  table: ReportTable,
  ledger: LedgerResult,
  status: Map<string, { status: BillStatus; due: number }>,
): ReportTable {
  // ledgerTable rows: [opening, ...one per ledger line, period total, closing].
  return {
    ...table,
    headers: [...table.headers, "Status", "Amount due"],
    numeric: [...table.numeric, false, true],
    widths: table.widths ? [...table.widths, 11, 15] : undefined,
    rows: table.rows.map((row, i) => {
      const line = i >= 1 && i <= ledger.lines.length ? ledger.lines[i - 1] : null;
      const st = line ? status.get(line.id) : undefined;
      return { ...row, cells: [...row.cells, st ? st.status : null, st ? st.due : null] };
    }),
  };
}
