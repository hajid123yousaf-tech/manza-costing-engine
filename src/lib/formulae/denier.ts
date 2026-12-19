/**
 * Denier ↔ Cotton Count reference table (Ne = 5315 / Denier basis) and lookup.
 *
 * Port of the old Manza ERP backend `routes/extras.js` FORMULAE section. The
 * old app fetched these from an Express API; here they run client side with
 * identical results.
 */

export interface DenierRow {
  denier: number;
  count: number;
}

export const DENIER_TO_COUNT: DenierRow[] = [
  { denier: 1, count: 5315.0 },
  { denier: 50, count: 106.3 },
  { denier: 53, count: 100.0 },
  { denier: 66, count: 80.0 },
  { denier: 75, count: 70.87 },
  { denier: 89, count: 60.0 },
  { denier: 100, count: 53.15 },
  { denier: 106, count: 50.0 },
  { denier: 133, count: 40.0 },
  { denier: 150, count: 35.43 },
  { denier: 177, count: 30.0 },
  { denier: 188, count: 28.35 },
  { denier: 190, count: 28.0 },
  { denier: 204, count: 26.0 },
  { denier: 225, count: 23.62 },
  { denier: 253, count: 21.0 },
  { denier: 266, count: 20.0 },
  { denier: 281, count: 18.9 },
  { denier: 300, count: 17.72 },
  { denier: 332, count: 16.0 },
  { denier: 475, count: 11.19 },
  { denier: 500, count: 10.63 },
  { denier: 532, count: 10.0 },
  { denier: 563, count: 9.45 },
  { denier: 585, count: 9.09 },
  { denier: 600, count: 8.86 },
  { denier: 759, count: 7.0 },
  { denier: 900, count: 5.91 },
  { denier: 1000, count: 5.32 },
  { denier: 1197, count: 4.44 },
  { denier: 1200, count: 4.43 },
  { denier: 1286, count: 4.13 },
  { denier: 1300, count: 4.09 },
  { denier: 1485, count: 3.58 },
  { denier: 1500, count: 3.54 },
  { denier: 1800, count: 2.95 },
  { denier: 1890, count: 2.81 },
  { denier: 2000, count: 2.66 },
  { denier: 2205, count: 2.41 },
  { denier: 2394, count: 2.22 },
  { denier: 2400, count: 2.21 },
  { denier: 2610, count: 2.04 },
  { denier: 2700, count: 1.97 },
  { denier: 2880, count: 1.85 },
  { denier: 2970, count: 1.79 },
  { denier: 3000, count: 1.77 },
  { denier: 3600, count: 1.48 },
  { denier: 4800, count: 1.11 },
  { denier: 5000, count: 1.06 },
  { denier: 5315, count: 1.0 },
  { denier: 6000, count: 0.89 },
  { denier: 7000, count: 0.78 },
  { denier: 7500, count: 0.71 },
  { denier: 8000, count: 0.66 },
  { denier: 9000, count: 0.59 },
  { denier: 10000, count: 0.53 },
];

export interface DenierLookupResult {
  denier: number;
  cotton_count: number;
  source: "table" | "formula";
  nearest_lower: DenierRow | null;
  nearest_upper: DenierRow | null;
}

/**
 * Exact table match → table value (source "table"). Otherwise
 * Ne = 5315 / denier rounded to 2 dp (source "formula") with the nearest
 * lower and upper table rows. Same logic as the old API route.
 * @throws {RangeError} when denier is not a positive number
 */
export function lookupDenierCount(denier: string | number): DenierLookupResult {
  const raw = parseFloat(denier as string);
  if (!raw || raw <= 0) throw new RangeError("denier must be a positive number");

  const exact = DENIER_TO_COUNT.find((r) => r.denier === raw);
  if (exact) {
    return { denier: raw, cotton_count: exact.count, source: "table", nearest_lower: null, nearest_upper: null };
  }

  const computed = Math.round((5315 / raw) * 100) / 100;
  const lower = [...DENIER_TO_COUNT].reverse().find((r) => r.denier < raw) || null;
  const upper = DENIER_TO_COUNT.find((r) => r.denier > raw) || null;

  return { denier: raw, cotton_count: computed, source: "formula", nearest_lower: lower, nearest_upper: upper };
}
