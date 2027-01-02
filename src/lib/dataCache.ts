import { EMPLOYEE_COLUMNS, type EmployeeRow } from "./attendanceSalary";
import { supabase } from "./supabase";
import type { Employee, Product, Size } from "./types";

/**
 * One in-memory cache for data that several pages read. Keys are "table:variant",
 * so a write clears every variant of its table. Callers must not change cached rows.
 */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

function store(key: string, at: number, value: Promise<unknown>) {
  const entry = { at, value };
  cache.set(key, entry);
  // A failed load is not kept, so the next page tries again.
  value.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
}

function fresh(key: string) {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < CACHE_MS ? hit : null;
}

/** Reuses what was loaded under `key` in the last 60 seconds. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = fresh(key);
  if (hit) return hit.value as Promise<T>;
  const value = load();
  store(key, Date.now(), value);
  return value;
}

/** Applies a saved change to a cached value without loading it again. Its age stays the same. */
export function updateCached<T>(key: string, change: (value: T) => T) {
  const hit = fresh(key);
  if (hit) store(key, hit.at, (hit.value as Promise<T>).then(change));
  else cache.delete(key);
}

/** Call after every write to one of these tables. */
export function clearCache(...tables: string[]) {
  for (const key of [...cache.keys()]) if (tables.includes(key.split(":")[0])) cache.delete(key);
}

// The next person to log in on this tab must not see what the last one loaded.
if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") cache.clear();
  });
}

/** The rows of a query; throws when it failed. */
export async function rowsOf<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

/* ---------- Small tables read by more than one module ---------- */

export type RateRow = { currency_code: string; rate_to_pkr: number };

export const loadExchangeRates = () =>
  cached("exchange_rates:all", () => rowsOf<RateRow>(supabase.from("exchange_rates").select("currency_code, rate_to_pkr")));

export type EmployeeListRow = Pick<Employee, "id" | "employee_code" | "name" | "designation" | "pay_type" | "is_active">;

/** Every employee, by code. */
export const loadEmployeeList = () =>
  cached("employees:list", () =>
    rowsOf<EmployeeListRow>(
      supabase
        .from("employees")
        .select("id, employee_code, name, designation, pay_type, is_active")
        .order("employee_code", { ascending: true }),
    ),
  );

/** Active employees with their pay and shift, by code. */
export const loadActiveEmployees = () =>
  cached("employees:active", () =>
    rowsOf<EmployeeRow>(
      supabase.from("employees").select(EMPLOYEE_COLUMNS).eq("is_active", true).order("employee_code", { ascending: true }),
    ),
  );

export type ProductRates = Omit<Product, "is_active" | "sort_order" | "created_at">;

export const loadActiveProducts = () =>
  cached("products:active", () =>
    rowsOf<ProductRates>(
      supabase
        .from("products")
        .select("id, name, cutting_rate, stitching_rate, threading_rate, packing_rate")
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
    ),
  );

/** Inactive products too: an older cost sheet can still use one. */
export const loadProductNames = () =>
  cached("products:names", () => rowsOf<Pick<Product, "id" | "name">>(supabase.from("products").select("id, name")));

export type SheetSize = Pick<Size, "id" | "name" | "sort_order">;

/** The active sizes of one cost sheet, in order. */
export const loadSheetSizes = (sheetId: string) =>
  cached(`sizes:${sheetId}`, () =>
    rowsOf<SheetSize>(
      supabase
        .from("sizes")
        .select("id, name, sort_order")
        .eq("cost_sheet_id", sheetId)
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
    ),
  );
