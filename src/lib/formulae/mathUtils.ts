/**
 * Formulae module — pure, stateless textile math.
 *
 * Faithful port of the old Manza ERP `frontend/src/lib/math_utils.js` plus the
 * `calculateFabricCost` function that lived inline in its `Formulae.jsx`.
 * Formulas, constants, rounding and error messages are kept exactly as they
 * were — do not "fix" them here.
 *
 * Inputs are raw values (usually strings from inputs); every function
 * parseFloat()s them itself, as the old code did.
 */

type Raw = string | number | null | undefined;

const pf = (v: Raw): number => parseFloat(v as string);

// ── Internal guard ─────────────────────────────────────────────────────────────

function assertPositive(...values: number[]): void {
  for (const v of values) {
    if (!Number.isFinite(v) || v <= 0) {
      throw new RangeError("Invalid dimensions or weight.");
    }
  }
}

// ── Towel / Fabric GSM ─────────────────────────────────────────────────────────

export type GsmGrade = "Lightweight" | "Standard" | "Premium" | "Ultra-Premium" | "Ultra-Plush";

/**
 * GSM = (weight_g × 10,000) / (length_cm × width_cm), rounded to 2 dp.
 * The grade is taken from the unrounded GSM, as in the old code.
 * @throws {RangeError} if any value is ≤ 0 or non-finite
 */
export function calcTowelGSM({ length, width, weight }: { length: Raw; width: Raw; weight: Raw }): {
  gsm: number;
  grade: GsmGrade;
} {
  const l = pf(length);
  const w = pf(width);
  const wt = pf(weight);
  assertPositive(l, w, wt);
  const gsm = (wt * 10_000) / (l * w);
  return { gsm: Math.round(gsm * 100) / 100, grade: gsmGrade(gsm) };
}

function gsmGrade(gsm: number): GsmGrade {
  if (gsm < 300) return "Lightweight";
  if (gsm < 450) return "Standard";
  if (gsm < 600) return "Premium";
  if (gsm < 900) return "Ultra-Premium";
  return "Ultra-Plush";
}

// ── Fabric GSM Calculator ──────────────────────────────────────────────────────

/**
 * Polyester Denier → Cotton Count (Ne): Ne = 5315 / Denier, rounded to 3 dp.
 * @throws {RangeError} if denier is ≤ 0 or non-finite
 */
export function convertPolyesterToCotton(denier: Raw): number {
  const d = pf(denier);
  if (!Number.isFinite(d) || d <= 0) throw new RangeError("Denier must be a positive number.");
  return Math.round((5315 / d) * 1000) / 1000;
}

/**
 * GSM contribution of one yarn system: (density × 24.40) / count, rounded to 2 dp.
 * Returns 0 when inputs are missing / not positive.
 */
export function calcFabricGSMComponent(density: Raw, count: Raw): number {
  const d = pf(density);
  const c = pf(count);
  if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(c) || c <= 0) return 0;
  return Math.round(((d * 24.4) / c) * 100) / 100;
}

// ── Knitted Product Costing ────────────────────────────────────────────────────

/**
 * costPerKg = price / weight (0 when weight is 0 or missing), rounded 2 dp.
 * usageRate = costPerKg × (blend/100) (0 when blend is missing), rounded 4 dp.
 * Note: usageRate uses the unrounded costPerKg, as in the old code. Never throws.
 */
export function calcKnittedRow({ price, weight, blend }: { price: Raw; weight: Raw; blend: Raw }): {
  costPerKg: number;
  usageRate: number;
} {
  const p = pf(price);
  const w = pf(weight);
  const b = pf(blend);
  const costPerKg = Number.isFinite(p) && Number.isFinite(w) && w > 0 ? p / w : 0;
  const usageRate = Number.isFinite(b) && b > 0 ? costPerKg * (b / 100) : 0;
  return {
    costPerKg: Math.round(costPerKg * 100) / 100,
    usageRate: Math.round(usageRate * 10000) / 10000,
  };
}

/** Sum of row usageRates, rounded to 2 dp. */
export function calcTotalBlendedCost(computedRows: { usageRate: number }[]): number {
  return Math.round(computedRows.reduce((sum, r) => sum + r.usageRate, 0) * 100) / 100;
}

// ── Fabric Costing & Conversion Engine ─────────────────────────────────────────

export interface FabricCostInput {
  warpDensity: string;
  weftDensity: string;
  warpCount: string;
  weftCount: string;
  reqMeters: string;
  reqWidth: string;
  warpRate: string;
  warpCartonWt: string;
  weftRate: string;
  weftCartonWt: string;
  convPerPick: string;
}

export interface FabricCostResult {
  warpWtMtr: number;
  weftWtMtr: number;
  totalWarpLbs: number;
  totalWeftLbs: number;
  warpKgs: number;
  weftKgs: number;
  warpBags: number;
  weftBags: number;
  warpRateLb: number;
  weftRateLb: number;
  warpCostMtr: number;
  weftCostMtr: number;
  convCost: number;
  finalRate: number;
  totalPrice: number;
}

/**
 * All intermediate values are kept at full double precision; only displayed
 * values are rounded by the caller (4 dp rates/weights, 2 dp kgs/bags/total).
 * @throws {Error} when a count or carton weight is not > 0
 */
export function calculateFabricCost(f: FabricCostInput): FabricCostResult {
  const n = (k: keyof FabricCostInput) => parseFloat(f[k]);
  if (!(n("warpCount") > 0)) throw new Error("Warp Count must be > 0");
  if (!(n("weftCount") > 0)) throw new Error("Weft Count must be > 0");
  if (!(n("warpCartonWt") > 0)) throw new Error("Warp Carton Weight must be > 0");
  if (!(n("weftCartonWt") > 0)) throw new Error("Weft Carton Weight must be > 0");

  const LBS_TO_KG = 2.2046;

  // Step 1 — Weights
  const warpWtMtr = (n("warpDensity") / n("warpCount")) * n("reqWidth") * 0.001367;
  const weftWtMtr = (n("weftDensity") / n("weftCount")) * n("reqWidth") * 0.001367;
  const totalWarpLbs = warpWtMtr * n("reqMeters");
  const totalWeftLbs = weftWtMtr * n("reqMeters");

  // Step 2 — Conversion & Bags
  const warpKgs = totalWarpLbs / LBS_TO_KG;
  const weftKgs = totalWeftLbs / LBS_TO_KG;
  const warpBags = warpKgs / (n("warpCartonWt") / LBS_TO_KG);
  const weftBags = weftKgs / (n("weftCartonWt") / LBS_TO_KG);

  // Step 3 — Costing
  const warpRateLb = n("warpRate") / n("warpCartonWt");
  const weftRateLb = n("weftRate") / n("weftCartonWt");
  const warpCostMtr = warpRateLb * warpWtMtr;
  const weftCostMtr = weftRateLb * weftWtMtr;
  const convCost = n("convPerPick") * n("weftDensity");

  // Step 4 — Totals
  const finalRate = warpCostMtr + weftCostMtr + convCost;
  const totalPrice = finalRate * n("reqMeters");

  return {
    warpWtMtr,
    weftWtMtr,
    totalWarpLbs,
    totalWeftLbs,
    warpKgs,
    weftKgs,
    warpBags,
    weftBags,
    warpRateLb,
    weftRateLb,
    warpCostMtr,
    weftCostMtr,
    convCost,
    finalRate,
    totalPrice,
  };
}
