import {
  computeSizeCost,
  rateForCurrency,
  sumRates,
  type FabricCategoryCost,
} from "./costing";
import { loadExchangeRates } from "./dataCache";
import { fetchAllPages } from "./ledgersData";
import type { CostSheetFabricConsumption, CostSheetItem, CostSheetRawMaterial, CurrencyCode, FabricType, Size } from "./types";

type ItemWithRates = Omit<CostSheetItem, "source_item_id"> & { cost_sheet_item_size_rates: { size_id: string; rate: number }[] };

/** Most sheet ids to put in one request address. */
const MAX_IDS = 100;

export interface SheetTotal {
  /** Highest total across the sheet's sizes, in PKR. */
  maxTotalPkr: number;
  /** Same figure converted to the sheet's display currency. */
  maxTotalDisplay: number;
  /** Lowest total across sizes, in the display currency. */
  minTotalDisplay: number;
  currency: CurrencyCode;
  sizeCount: number;
}

/** One item's rate per size id. */
export const sizeRateMap = (rates: { size_id: string; rate: number }[]): Record<string, number> =>
  Object.fromEntries(rates.map((r) => [r.size_id, Number(r.rate)]));

/**
 * Load every dependency for a set of cost sheets in bulk and return the
 * computed cost range per sheet. Used by the dashboard and the list view.
 */
export async function loadSheetTotals(
  sheets: { id: string; display_currency: CurrencyCode }[],
): Promise<Record<string, SheetTotal>> {
  if (sheets.length > MAX_IDS) {
    const [head, rest] = await Promise.all([loadSheetTotals(sheets.slice(0, MAX_IDS)), loadSheetTotals(sheets.slice(MAX_IDS))]);
    return { ...head, ...rest };
  }
  const ids = sheets.map((s) => s.id);
  const out: Record<string, SheetTotal> = {};
  for (const s of sheets) {
    out[s.id] = {
      maxTotalPkr: 0,
      maxTotalDisplay: 0,
      minTotalDisplay: 0,
      currency: s.display_currency,
      sizeCount: 0,
    };
  }
  if (ids.length === 0) return out;

  const [components, fabricConsumption, items, sizes, rates] = await Promise.all([
    fetchAllPages<Pick<CostSheetRawMaterial, "cost_sheet_id" | "rate" | "fabric_type">>(
      "cost_sheet_raw_materials",
      "cost_sheet_id, rate, fabric_type",
      ["id"],
      (q) => q.in("cost_sheet_id", ids),
    ),
    fetchAllPages<Omit<CostSheetFabricConsumption, "id">>(
      "cost_sheet_fabric_consumption",
      "cost_sheet_id, fabric_type, size_id, consumption",
      ["id"],
      (q) => q.in("cost_sheet_id", ids),
    ),
    fetchAllPages<ItemWithRates>(
      "cost_sheet_items",
      "id, cost_sheet_id, name, unit, rate, sort_order, varies_by_size, cost_sheet_item_size_rates(size_id, rate)",
      ["id"],
      (q) => q.in("cost_sheet_id", ids),
    ),
    fetchAllPages<Pick<Size, "id" | "cost_sheet_id">>("sizes", "id, cost_sheet_id", ["id"], (q) =>
      q.eq("is_active", true).in("cost_sheet_id", ids),
    ),
    loadExchangeRates(),
  ]);

  const activeSizeIdsBySheet = new Map<string, string[]>();
  for (const s of sizes) {
    const list = activeSizeIdsBySheet.get(s.cost_sheet_id as string) ?? [];
    list.push(s.id);
    activeSizeIdsBySheet.set(s.cost_sheet_id as string, list);
  }

  for (const sheet of sheets) {
    const category = (type: FabricType): FabricCategoryCost => {
      const totalPerUnit = sumRates(
        components.filter(
          (c) => c.cost_sheet_id === sheet.id && c.fabric_type === type,
        ),
      );
      const consumption: Record<string, number> = {};
      for (const c of fabricConsumption) {
        if (c.cost_sheet_id === sheet.id && c.fabric_type === type) {
          consumption[c.size_id] = Number(c.consumption);
        }
      }
      return { totalPerUnit, consumption };
    };

    const imported = category("imported");
    const local = category("local");

    const sheetItems = items
      .filter((i) => i.cost_sheet_id === sheet.id)
      .map((i) => ({
        id: i.id,
        name: i.name,
        unit: i.unit,
        rate: Number(i.rate),
        sort_order: Number(i.sort_order),
        variesBySize: Boolean(i.varies_by_size),
        sizeRates: i.varies_by_size ? sizeRateMap(i.cost_sheet_item_size_rates) : {},
      }));

    const rateToPkr = rateForCurrency(rates, sheet.display_currency);

    const totals = (activeSizeIdsBySheet.get(sheet.id) ?? []).map(
      (sizeId) =>
        computeSizeCost(sizeId, imported, local, sheetItems, rateToPkr).totalPkr,
    );

    const maxPkr = totals.length ? Math.max(...totals) : 0;
    const minPkr = totals.length ? Math.min(...totals) : 0;

    out[sheet.id] = {
      maxTotalPkr: maxPkr,
      maxTotalDisplay: maxPkr / (rateToPkr > 0 ? rateToPkr : 1),
      minTotalDisplay: minPkr / (rateToPkr > 0 ? rateToPkr : 1),
      currency: sheet.display_currency,
      sizeCount: totals.length,
    };
  }

  return out;
}
