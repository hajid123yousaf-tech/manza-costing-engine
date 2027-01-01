"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import {
  makeLookups,
  num,
  type ExchangeRate,
  type LedgerBankAccount,
  type LedgerExpenseCategory,
  type LedgerSettings,
  type LedgerSupplier,
  type LedgerVoucher,
  type Lookups,
} from "./ledgers";

export interface LedgerData {
  suppliers: LedgerSupplier[];
  banks: LedgerBankAccount[];
  categories: LedgerExpenseCategory[];
  settings: LedgerSettings | null;
  vouchers: LedgerVoucher[];
  rates: ExchangeRate[];
  /** For the expense voucher "Employee" picker and showing names (read only). */
  employees: LedgerEmployee[];
}

export interface LedgerEmployee {
  id: string;
  employee_code: number;
  name: string;
  is_active: boolean;
}

const PAGE = 1000;

type SelectQuery = ReturnType<ReturnType<typeof supabase.from>["select"]>;

/**
 * PostgREST caps a response at 1000 rows. Counts the rows first, then loads
 * every page in parallel and joins them in page order. `orderBy` must end in a
 * unique column, or rows that tie could repeat or go missing between pages.
 */
export async function fetchAllPages<T>(
  table: string,
  columns: string,
  orderBy: string[],
  filter: (q: SelectQuery) => SelectQuery = (q) => q,
): Promise<T[]> {
  const { count, error } = await filter(supabase.from(table).select("id", { count: "exact", head: true }));
  // A failed head request has no body, so its message can be empty.
  if (error || count === null) throw new Error(error?.message || `Failed to load ${table}.`);
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(count / PAGE) }, async (_, i) => {
      let q = filter(supabase.from(table).select(columns));
      for (const column of orderBy) q = q.order(column, { ascending: true });
      const { data, error: err } = await q.range(i * PAGE, (i + 1) * PAGE - 1);
      if (err) throw new Error(err.message);
      return (data ?? []) as T[];
    }),
  );
  return pages.flat();
}

/* ---------- Voucher cache (shared by every Ledgers page) ---------- */

const VOUCHER_CACHE_MS = 60_000;
const voucherCache = new Map<string, { at: number; rows: Promise<unknown> }>();

/** Reuses voucher rows loaded under `key` in the last 60 seconds. Callers must not mutate them. */
export function cachedVouchers<T>(key: string, load: () => Promise<T[]>): Promise<T[]> {
  const hit = voucherCache.get(key);
  if (hit && Date.now() - hit.at < VOUCHER_CACHE_MS) return hit.rows as Promise<T[]>;
  const entry = { at: Date.now(), rows: load() };
  voucherCache.set(key, entry);
  // A failed load is not kept, so the next page tries again.
  entry.rows.catch(() => {
    if (voucherCache.get(key) === entry) voucherCache.delete(key);
  });
  return entry.rows;
}

/** Call after every voucher write (create, edit, void, restore). */
export function clearVoucherCache() {
  voucherCache.clear();
}

/** Every column any Ledgers page reads: the loaded rows are shared by all of them. */
const VOUCHER_COLUMNS =
  "id, voucher_no, voucher_type, voucher_date, supplier_id, expense_category_id, employee_id, payment_mode, " +
  "bank_account_id, to_mode, to_bank_account_id, amount, currency, exchange_rate, amount_pkr, description, " +
  "reference_no, due_date, status, void_reason, created_at, " +
  "created_by_email, voided_by_email, voided_at";

async function fetchAllVouchers(): Promise<LedgerVoucher[]> {
  const rows = await fetchAllPages<LedgerVoucher>("ledger_vouchers", VOUCHER_COLUMNS, [
    "voucher_date",
    "created_at",
    "id",
  ]);
  return rows.map((v) => ({
    ...v,
    amount: num(v.amount),
    exchange_rate: num(v.exchange_rate),
    amount_pkr: num(v.amount_pkr),
  }));
}

export async function fetchLedgerData(): Promise<LedgerData> {
  const [supRes, bankRes, catRes, setRes, rateRes, empRes, vouchers] = await Promise.all([
    supabase
      .from("ledger_suppliers")
      .select(
        "id, name, contact_person, phone, address, ntn, category, currency, opening_balance, opening_balance_side, opening_date, notes, is_active",
      )
      .order("name", { ascending: true }),
    supabase
      .from("ledger_bank_accounts")
      .select("id, name, bank_name, account_number, currency, opening_balance, opening_date, is_active")
      .order("name", { ascending: true }),
    supabase
      .from("ledger_expense_categories")
      .select("id, name, sort_order, is_active")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    supabase.from("ledger_settings").select("id, cash_opening_balance, cash_opening_date").eq("id", 1).maybeSingle(),
    supabase.from("exchange_rates").select("currency_code, rate_to_pkr"),
    supabase.from("employees").select("id, employee_code, name, is_active").order("name", { ascending: true }),
    cachedVouchers("all", fetchAllVouchers),
  ]);
  const err = supRes.error || bankRes.error || catRes.error || setRes.error || rateRes.error || empRes.error;
  if (err) throw new Error(err.message);
  return {
    suppliers: ((supRes.data ?? []) as LedgerSupplier[]).map((s) => ({
      ...s,
      opening_balance: num(s.opening_balance),
    })),
    banks: ((bankRes.data ?? []) as LedgerBankAccount[]).map((b) => ({
      ...b,
      opening_balance: num(b.opening_balance),
    })),
    categories: (catRes.data ?? []) as LedgerExpenseCategory[],
    settings: setRes.data
      ? {
          ...(setRes.data as LedgerSettings),
          cash_opening_balance: num((setRes.data as LedgerSettings).cash_opening_balance),
        }
      : null,
    vouchers,
    rates: ((rateRes.data ?? []) as ExchangeRate[]).map((r) => ({
      currency_code: r.currency_code,
      rate_to_pkr: num(r.rate_to_pkr),
    })),
    employees: (empRes.data ?? []) as LedgerEmployee[],
  };
}

/** Loads every ledger table once per page (vouchers from the shared cache); `reload()` after a write. */
export function useLedgerData() {
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const d = await fetchLedgerData();
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load ledgers.");
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await reload();
    })();
  }, [reload]);

  const lookups: Lookups | null = useMemo(
    () => (data ? makeLookups(data.suppliers, data.banks, data.categories, data.rates) : null),
    [data],
  );

  return { data, lookups, error, setError, loading: !data && !error, reload };
}
