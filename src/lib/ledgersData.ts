"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cached, clearCache, loadExchangeRates, rowsOf, updateCached } from "./dataCache";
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
 * PostgREST caps a response at 1000 rows. The first page also counts the rows;
 * any other pages load in parallel and are joined in page order. `orderBy` must end in a
 * unique column, or rows that tie could repeat or go missing between pages.
 */
export async function fetchAllPages<T>(
  table: string,
  columns: string,
  orderBy: string[],
  filter: (q: SelectQuery) => SelectQuery = (q) => q,
): Promise<T[]> {
  const loadPage = async (i: number) => {
    let q = filter(supabase.from(table).select(columns, i === 0 ? { count: "exact" } : undefined));
    for (const column of orderBy) q = q.order(column, { ascending: true });
    const { data, count, error } = await q.range(i * PAGE, (i + 1) * PAGE - 1);
    if (error) throw new Error(error.message || `Failed to load ${table}.`);
    return { rows: (data ?? []) as T[], count };
  };
  const first = await loadPage(0);
  if (first.count === null) throw new Error(`Failed to load ${table}.`);
  const others = await Promise.all(
    Array.from({ length: Math.max(0, Math.ceil(first.count / PAGE) - 1) }, (_, i) => loadPage(i + 1)),
  );
  return [first, ...others].flatMap((p) => p.rows);
}

/* ---------- Voucher cache (shared by every Ledgers page) ---------- */

/** Every column any Ledgers page reads: the loaded rows are shared by all of them. */
export const VOUCHER_COLUMNS =
  "id, voucher_no, voucher_type, voucher_date, supplier_id, expense_category_id, employee_id, payment_mode, " +
  "bank_account_id, to_mode, to_bank_account_id, amount, currency, exchange_rate, amount_pkr, description, " +
  "reference_no, due_date, status, void_reason, created_at, " +
  "created_by_email, voided_by_email, voided_at";

const cleanVoucher = (v: LedgerVoucher): LedgerVoucher => ({
  ...v,
  amount: num(v.amount),
  exchange_rate: num(v.exchange_rate),
  amount_pkr: num(v.amount_pkr),
});

async function fetchAllVouchers(): Promise<LedgerVoucher[]> {
  const rows = await fetchAllPages<LedgerVoucher>("ledger_vouchers", VOUCHER_COLUMNS, [
    "voucher_date",
    "created_at",
    "id",
  ]);
  return rows.map(cleanVoucher);
}

const before = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Puts one saved voucher in its place, in the order the list was loaded in. */
function withVoucher(list: LedgerVoucher[], v: LedgerVoucher): LedgerVoucher[] {
  return [...list.filter((x) => x.id !== v.id), v].sort(
    (a, b) => before(a.voucher_date, b.voucher_date) || before(a.created_at, b.created_at) || before(a.id, b.id),
  );
}

/* Small reference tables: call clearCache("<table>") after writing to one. */

const loadSuppliers = () =>
  cached("ledger_suppliers:all", async () => {
    const rows = await rowsOf<LedgerSupplier>(
      supabase
        .from("ledger_suppliers")
        .select(
          "id, name, contact_person, phone, address, ntn, category, currency, opening_balance, opening_balance_side, opening_date, notes, is_active",
        )
        .order("name", { ascending: true }),
    );
    return rows.map((s) => ({ ...s, opening_balance: num(s.opening_balance) }));
  });

const loadBanks = () =>
  cached("ledger_bank_accounts:all", async () => {
    const rows = await rowsOf<LedgerBankAccount>(
      supabase
        .from("ledger_bank_accounts")
        .select("id, name, bank_name, account_number, currency, opening_balance, opening_date, is_active")
        .order("name", { ascending: true }),
    );
    return rows.map((b) => ({ ...b, opening_balance: num(b.opening_balance) }));
  });

const loadCategories = () =>
  cached("ledger_expense_categories:all", () =>
    rowsOf<LedgerExpenseCategory>(
      supabase
        .from("ledger_expense_categories")
        .select("id, name, sort_order, is_active")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
    ),
  );

const loadSettings = () =>
  cached("ledger_settings:all", async () => {
    const [row] = await rowsOf<LedgerSettings>(
      supabase.from("ledger_settings").select("id, cash_opening_balance, cash_opening_date").eq("id", 1),
    );
    return row ? { ...row, cash_opening_balance: num(row.cash_opening_balance) } : null;
  });

const loadEmployeesByName = () =>
  cached("employees:by-name", () =>
    rowsOf<LedgerEmployee>(
      supabase.from("employees").select("id, employee_code, name, is_active").order("name", { ascending: true }),
    ),
  );

async function fetchReferences(): Promise<Omit<LedgerData, "vouchers">> {
  const [suppliers, banks, categories, settings, rates, employees] = await Promise.all([
    loadSuppliers(),
    loadBanks(),
    loadCategories(),
    loadSettings(),
    loadExchangeRates(),
    loadEmployeesByName(),
  ]);
  return {
    suppliers,
    banks,
    categories,
    settings,
    rates: rates.map((r) => ({ currency_code: r.currency_code, rate_to_pkr: num(r.rate_to_pkr) })),
    employees,
  };
}

export async function fetchLedgerData(): Promise<LedgerData> {
  const [references, vouchers] = await Promise.all([fetchReferences(), cached("ledger_vouchers:all", fetchAllVouchers)]);
  return { ...references, vouchers };
}

/**
 * Loads every ledger table once per page, from the shared cache when it can.
 * After a write: `reload()` for a reference table (clear its cache first) and
 * `applyVoucher()` for a voucher. Neither loads the vouchers again.
 */
export function useLedgerData() {
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const references = await fetchReferences();
      setData((d) => (d ? { ...references, vouchers: d.vouchers } : d));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load ledgers.");
    }
  }, []);

  /** `row` is the saved voucher as the database returned it (VOUCHER_COLUMNS). */
  const applyVoucher = useCallback((row: LedgerVoucher) => {
    const v = cleanVoucher(row);
    updateCached<LedgerVoucher[]>("ledger_vouchers:all", (list) => withVoucher(list, v));
    clearCache("salary_payments");
    setData((d) => (d ? { ...d, vouchers: withVoucher(d.vouchers, v) } : d));
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        setData(await fetchLedgerData());
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load ledgers.");
      }
    })();
  }, []);

  const lookups: Lookups | null = useMemo(
    () => (data ? makeLookups(data.suppliers, data.banks, data.categories, data.rates) : null),
    [data],
  );

  return { data, lookups, error, setError, loading: !data && !error, reload, applyVoucher };
}
