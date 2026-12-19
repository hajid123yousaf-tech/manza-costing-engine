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

/** PostgREST caps a response at 1000 rows by default — page through all vouchers. */
async function fetchAllVouchers(): Promise<LedgerVoucher[]> {
  const out: LedgerVoucher[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("ledger_vouchers")
      .select("*")
      .order("voucher_date", { ascending: true })
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as LedgerVoucher[];
    for (const v of rows) {
      out.push({
        ...v,
        amount: num(v.amount),
        exchange_rate: num(v.exchange_rate),
        amount_pkr: num(v.amount_pkr),
      });
    }
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function fetchLedgerData(): Promise<LedgerData> {
  const [supRes, bankRes, catRes, setRes, rateRes, empRes, vouchers] = await Promise.all([
    supabase.from("ledger_suppliers").select("*").order("name", { ascending: true }),
    supabase.from("ledger_bank_accounts").select("*").order("name", { ascending: true }),
    supabase
      .from("ledger_expense_categories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    supabase.from("ledger_settings").select("*").eq("id", 1).maybeSingle(),
    supabase.from("exchange_rates").select("currency_code, rate_to_pkr"),
    supabase.from("employees").select("id, employee_code, name, is_active").order("name", { ascending: true }),
    fetchAllVouchers(),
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

/** Loads every ledger table once per page; `reload()` after a write. */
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
