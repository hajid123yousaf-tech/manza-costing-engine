"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Calculator, ChevronDown, ChevronUp, FlaskConical, RefreshCw, Zap } from "lucide-react";
import { Button, Card, cn } from "@/components/ui";
import {
  calcFabricGSMComponent,
  calcKnittedRow,
  calcTotalBlendedCost,
  calcTowelGSM,
  calculateFabricCost,
  convertPolyesterToCotton,
  type FabricCostInput,
  type GsmGrade,
} from "@/lib/formulae/mathUtils";
import { DENIER_TO_COUNT, lookupDenierCount, type DenierLookupResult } from "@/lib/formulae/denier";
import type { CategoryKey, FormulaValues, GenericFormula } from "@/lib/formulae/definitions";

/* ---------- Category accents (app palette) ---------- */

export interface Accent {
  /** Soft pastel surface for headers / result panels. */
  soft: string;
  /** Readable accent text colour on white or the soft surface. */
  text: string;
}

export const ACCENTS: Record<CategoryKey, Accent> = {
  fabric: { soft: "bg-lavender", text: "text-[#5b4bc4]" },
  costing: { soft: "bg-mint", text: "text-[#0f766e]" },
  production: { soft: "bg-peach", text: "text-[#b45309]" },
  measurements: { soft: "bg-lime", text: "text-[#3f6212]" },
};

/* ---------- Shared bits ---------- */

const numInput = "field text-right tabular-nums";
const selectOnFocus = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

function Label({ children }: { children: ReactNode }) {
  return <span className="mb-1.5 block text-[0.85rem] font-medium text-ink">{children}</span>;
}

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-danger-line bg-[#fdf2f2] px-4 py-2.5 text-[0.85rem] font-medium text-danger-ink">
      {children}
    </div>
  );
}

function LiveBadge({ accent }: { accent: Accent }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wider",
        accent.soft,
        accent.text,
      )}
    >
      <Zap size={10} /> Live
    </span>
  );
}

function ResetButton({ onClick, title = "Reset" }: { onClick: () => void; title?: string }) {
  return (
    <Button variant="ghost" className="shrink-0 px-2.5" onClick={onClick} title={title} aria-label={title}>
      <RefreshCw size={15} />
    </Button>
  );
}

function ToolHeader({
  title,
  accent,
  live = false,
  lines,
  onReset,
  resetTitle,
}: {
  title: string;
  accent: Accent;
  live?: boolean;
  lines: ReactNode[];
  onReset?: () => void;
  resetTitle?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-hairline px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="mb-2 flex flex-wrap items-center gap-2.5">
          <h3 className="text-[1.02rem] font-semibold tracking-tight text-ink">{title}</h3>
          {live ? <LiveBadge accent={accent} /> : null}
        </div>
        <div className={cn("rounded-xl px-3 py-2 font-mono text-[0.78rem] leading-relaxed", accent.soft, accent.text)}>
          {lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      </div>
      {onReset ? <ResetButton onClick={onReset} title={resetTitle} /> : null}
    </div>
  );
}

/* ---------- Towel GSM Calculator ---------- */

const GRADE_STYLE: Record<GsmGrade, string> = {
  Lightweight: "bg-[#e0ecfd] text-[#1d4ed8]",
  Standard: "bg-mint text-[#0f766e]",
  Premium: "bg-[#fef3c7] text-[#92400e]",
  "Ultra-Premium": "bg-lavender text-[#5b4bc4]",
  "Ultra-Plush": "bg-[#fde2e2] text-danger-ink",
};

export function TowelGSMCard({ accent }: { accent: Accent }) {
  const [length, setLength] = useState("");
  const [width, setWidth] = useState("");
  const [weight, setWeight] = useState("");

  // Live, same as the old effect: nothing when all empty; warning only once all three are touched.
  const { result, error } = useMemo(() => {
    if (!length && !width && !weight) return { result: null, error: "" };
    try {
      return { result: calcTowelGSM({ length, width, weight }), error: "" };
    } catch (e) {
      const touched = length !== "" && width !== "" && weight !== "";
      return { result: null, error: touched ? (e as Error).message : "" };
    }
  }, [length, width, weight]);

  function reset() {
    setLength("");
    setWidth("");
    setWeight("");
  }

  return (
    <Card className="col-span-full overflow-hidden">
      <ToolHeader
        title="Towel GSM Calculator"
        accent={accent}
        live
        lines={["GSM = (Weight g × 10,000) ÷ (Length cm × Width cm)"]}
        onReset={reset}
      />
      <div className="p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block">
            <Label>Length (cm)</Label>
            <input type="number" min="0.01" step="any" className={numInput} placeholder="e.g. 140" value={length} onChange={(e) => setLength(e.target.value)} onFocus={selectOnFocus} />
          </label>
          <label className="block">
            <Label>Width (cm)</Label>
            <input type="number" min="0.01" step="any" className={numInput} placeholder="e.g. 70" value={width} onChange={(e) => setWidth(e.target.value)} onFocus={selectOnFocus} />
          </label>
          <label className="block">
            <Label>Weight (g)</Label>
            <input type="number" min="0.01" step="any" className={numInput} placeholder="e.g. 490" value={weight} onChange={(e) => setWeight(e.target.value)} onFocus={selectOnFocus} />
          </label>
        </div>

        {error ? (
          <div className="mt-4">
            <ErrorBox>⚠ {error}</ErrorBox>
          </div>
        ) : null}

        {result ? (
          <div className={cn("mt-4 flex flex-wrap items-center gap-5 rounded-2xl px-5 py-4", accent.soft)}>
            <div>
              <div className={cn("mb-1 text-[0.7rem] font-semibold uppercase tracking-wider", accent.text)}>GSM Result</div>
              <div className="text-[2.6rem] font-bold leading-none tabular-nums text-ink">{result.gsm.toLocaleString()}</div>
              <div className="mt-1 text-[0.8rem] text-ink-soft">grams per m²</div>
            </div>
            <div className="hidden h-14 w-px shrink-0 bg-ink/10 sm:block" />
            <div className="space-y-1.5">
              <div className="text-[0.7rem] font-semibold uppercase tracking-wider text-ink-soft">Grade</div>
              <span className={cn("inline-flex items-center rounded-full px-3 py-1 text-[0.9rem] font-semibold", GRADE_STYLE[result.grade] ?? GRADE_STYLE.Standard)}>
                {result.grade}
              </span>
              <div className="text-[0.75rem] text-ink-soft">
                {result.gsm < 300
                  ? "Beach / gym towels"
                  : result.gsm < 450
                    ? "Everyday use towels"
                    : result.gsm < 600
                      ? "Soft, hotel-quality"
                      : result.gsm < 900
                        ? "Luxury / spa grade"
                        : "Maximum plush weight"}
              </div>
            </div>
          </div>
        ) : null}

        {!result && !error ? (
          <div className="mt-4 grid grid-cols-5 gap-1.5 text-center">
            {(
              [
                { label: "< 300", grade: "Lightweight", style: GRADE_STYLE.Lightweight },
                { label: "300–449", grade: "Standard", style: GRADE_STYLE.Standard },
                { label: "450–599", grade: "Premium", style: GRADE_STYLE.Premium },
                { label: "600–899", grade: "Ultra-Prem", style: GRADE_STYLE["Ultra-Premium"] },
                { label: "900+", grade: "Ultra-Plush", style: GRADE_STYLE["Ultra-Plush"] },
              ] as const
            ).map((r) => (
              <div key={r.grade} className={cn("rounded-xl px-1 py-2", r.style)}>
                <div className="text-[0.66rem] font-bold uppercase tracking-wider">{r.label}</div>
                <div className="mt-0.5 text-[0.7rem] font-medium opacity-80">{r.grade}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/* ---------- Fabric GSM Calculator ---------- */

const MATERIAL_TYPES = ["Cotton", "Polyester", "Poly-Cotton"] as const;
type Material = (typeof MATERIAL_TYPES)[number];
interface Yarn {
  density: string;
  count: string;
  material: Material;
}
const EMPTY_YARN: Yarn = { density: "", count: "", material: "Cotton" };

function effectiveCount(yarn: Yarn): number {
  if (yarn.material === "Polyester") {
    try {
      return convertPolyesterToCotton(yarn.count);
    } catch {
      return 0;
    }
  }
  return parseFloat(yarn.count) || 0;
}

function YarnPanel({
  label,
  yarn,
  onChange,
  accent,
}: {
  label: string;
  yarn: Yarn;
  onChange: (y: Yarn) => void;
  accent: Accent;
}) {
  const isPolyester = yarn.material === "Polyester";

  let convertedNe: number | null = null;
  if (isPolyester && yarn.count !== "") {
    try {
      convertedNe = convertPolyesterToCotton(yarn.count);
    } catch {
      /* invalid — shown inline */
    }
  }

  const effCount = isPolyester ? (convertedNe ?? 0) : parseFloat(yarn.count) || 0;
  const component = calcFabricGSMComponent(yarn.density, effCount);

  return (
    <div className="flex-1 space-y-3 rounded-2xl border border-hairline bg-canvas/60 p-4">
      <div className="flex items-center justify-between">
        <span className={cn("text-[0.75rem] font-bold uppercase tracking-[0.18em]", accent.text)}>{label}</span>
        {component > 0 ? (
          <span className={cn("rounded-full px-2 py-0.5 text-[0.72rem] font-semibold tabular-nums", accent.soft, accent.text)}>
            {component.toFixed(2)} GSM
          </span>
        ) : null}
      </div>

      <div>
        <Label>Material Type</Label>
        <div className="flex gap-1 rounded-full border border-hairline bg-surface p-1">
          {MATERIAL_TYPES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChange({ ...yarn, material: m, count: "" })}
              className={cn(
                "flex-1 rounded-full px-2 py-1.5 text-[0.8rem] font-medium transition-colors",
                yarn.material === m ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <label className="block">
        <Label>Density (threads/cm)</Label>
        <input type="number" min="0" step="any" className={numInput} placeholder="e.g. 20" value={yarn.density} onChange={(e) => onChange({ ...yarn, density: e.target.value })} onFocus={selectOnFocus} />
      </label>

      <label className="block">
        <Label>{isPolyester ? "Denier (D)" : "Count (Ne)"}</Label>
        <input
          type="number"
          min="0"
          step="any"
          className={numInput}
          placeholder={isPolyester ? "e.g. 75" : "e.g. 30"}
          value={yarn.count}
          onChange={(e) => onChange({ ...yarn, count: e.target.value })}
          onFocus={selectOnFocus}
        />
        {isPolyester && yarn.count !== "" ? (
          <span className={cn("mt-1 block text-[0.75rem] tabular-nums", convertedNe ? accent.text : "text-danger-ink")}>
            {convertedNe ? `5315 ÷ ${yarn.count}D = ${convertedNe} Ne` : "Invalid Denier value"}
          </span>
        ) : null}
      </label>

      {component > 0 ? (
        <div className="rounded-lg bg-surface px-2.5 py-1.5 text-[0.75rem] leading-relaxed tabular-nums text-ink-soft">
          ({yarn.density} × 24.40) ÷ {effCount.toFixed(3)} Ne ={" "}
          <span className={cn("font-bold", accent.text)}>{component.toFixed(2)}</span>
        </div>
      ) : null}
    </div>
  );
}

export function FabricGSMCard({ accent }: { accent: Accent }) {
  const [weft, setWeft] = useState<Yarn>({ ...EMPTY_YARN });
  const [warp, setWarp] = useState<Yarn>({ ...EMPTY_YARN });

  function reset() {
    setWeft({ ...EMPTY_YARN });
    setWarp({ ...EMPTY_YARN });
  }

  const weftComponent = calcFabricGSMComponent(weft.density, effectiveCount(weft));
  const warpComponent = calcFabricGSMComponent(warp.density, effectiveCount(warp));
  const totalGSM = Math.round((weftComponent + warpComponent) * 100) / 100;

  return (
    <Card className="col-span-full overflow-hidden">
      <ToolHeader
        title="Fabric GSM Calculator"
        accent={accent}
        live
        lines={[
          "Weft / Warp Component = (Density × 24.40) ÷ Count (Ne)",
          "Total Fabric GSM = Weft Component + Warp Component",
          <span key="p" className="opacity-70">
            Polyester: Ne = 5315 ÷ Denier  ·  Cotton / Poly-Cotton: Ne used directly
          </span>,
        ]}
        onReset={reset}
      />
      <div className="space-y-4 p-5">
        <div className="flex flex-col gap-4 md:flex-row">
          <YarnPanel label="Weft" yarn={weft} onChange={setWeft} accent={accent} />
          <YarnPanel label="Warp" yarn={warp} onChange={setWarp} accent={accent} />
        </div>

        <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4", accent.soft)}>
          <div className="space-y-0.5">
            <div className={cn("text-[0.72rem] font-bold uppercase tracking-wider", accent.text)}>Total Fabric GSM</div>
            {weftComponent > 0 || warpComponent > 0 ? (
              <div className="text-[0.78rem] tabular-nums text-ink-soft">
                {weftComponent > 0 ? `Weft ${weftComponent.toFixed(2)}` : "Weft —"}
                {" + "}
                {warpComponent > 0 ? `Warp ${warpComponent.toFixed(2)}` : "Warp —"}
              </div>
            ) : null}
          </div>
          <div className={cn("text-[2.6rem] font-bold leading-none tabular-nums", totalGSM > 0 ? "text-ink" : "text-ink-soft opacity-30")}>
            {totalGSM > 0 ? totalGSM.toFixed(2) : "—"}
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ---------- Fabric Costing & Conversion Engine ---------- */

const EMPTY_FCE: FabricCostInput = {
  warpDensity: "",
  weftDensity: "",
  warpCount: "",
  weftCount: "",
  reqMeters: "",
  reqWidth: "",
  warpRate: "",
  warpCartonWt: "",
  weftRate: "",
  weftCartonWt: "",
  convPerPick: "",
};

function FCEStepBox({ num, title, accent, children }: { num: number; title: string; accent: Accent; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-hairline p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className={cn("rounded-md px-1.5 py-0.5 text-[0.65rem] font-bold", accent.soft, accent.text)}>STEP {num}</span>
        <span className="text-[0.72rem] font-semibold uppercase tracking-wider text-ink-soft">{title}</span>
      </div>
      {children}
    </div>
  );
}

function FCERow({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-[0.82rem] text-ink-soft">{label}</span>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[0.85rem] font-semibold tabular-nums text-ink">{value}</span>
        {unit ? <span className="text-[0.72rem] text-ink-soft">{unit}</span> : null}
      </div>
    </div>
  );
}

function FCEMaterialBlock({ label, kgs, bags, accent }: { label: string; kgs: string | null; bags: string | null; accent: Accent }) {
  const has = kgs != null;
  return (
    <div className="flex-1 space-y-1 rounded-2xl bg-canvas p-4">
      <div className={cn("mb-2 text-[0.72rem] font-bold uppercase tracking-[0.18em]", accent.text)}>{label}</div>
      <div className={cn("text-[1.5rem] font-bold leading-none tabular-nums", has ? "text-ink" : "text-ink-soft opacity-30")}>{kgs ?? "—"}</div>
      <div className="text-[0.78rem] font-medium text-ink-soft">Kgs</div>
      <div className="mt-2 border-t border-hairline pt-2">
        <div className={cn("text-[1.2rem] font-bold leading-none tabular-nums", has ? accent.text : "text-ink-soft opacity-30")}>{bags ?? "—"}</div>
        <div className="mt-0.5 text-[0.78rem] font-medium text-ink-soft">bags</div>
      </div>
    </div>
  );
}

function FCEInputGroup({ title, accent, children }: { title: string; accent: Accent; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className={cn("text-[0.72rem] font-bold uppercase tracking-[0.16em]", accent.text)}>{title}</div>
      <div className="grid grid-cols-2 gap-3">{children}</div>
    </div>
  );
}

export function FabricCostingEngineCard({ accent }: { accent: Accent }) {
  const [form, setForm] = useState<FabricCostInput>({ ...EMPTY_FCE });
  const set = (k: keyof FabricCostInput, v: string) => setForm((p) => ({ ...p, [k]: v }));

  // Results only once every field is filled; validation errors from calculateFabricCost.
  const { result, error } = useMemo(() => {
    if (!Object.values(form).every((v) => v !== "")) return { result: null, error: "" };
    try {
      return { result: calculateFabricCost(form), error: "" };
    } catch (e) {
      return { result: null, error: (e as Error).message };
    }
  }, [form]);

  function reset() {
    setForm({ ...EMPTY_FCE });
  }

  const dp = (v: number | null | undefined, d = 4) =>
    v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  const dp2 = (v: number | null | undefined) => dp(v, 2);
  const pkr = (v: number | null | undefined) =>
    v == null ? "—" : `PKR ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const input = (k: keyof FabricCostInput, label: string, placeholder: string) => (
    <label className="block">
      <Label>{label}</Label>
      <input type="number" min="0" step="any" className={numInput} placeholder={placeholder} value={form[k]} onChange={(e) => set(k, e.target.value)} onFocus={selectOnFocus} />
    </label>
  );

  return (
    <Card className="col-span-full overflow-hidden">
      <ToolHeader
        title="Fabric Costing & Conversion Engine"
        accent={accent}
        live
        lines={[
          <div key="g" className="grid grid-cols-1 gap-x-6 gap-y-0.5 md:grid-cols-2">
            <div>Warp/Weft Wt/Mtr (lbs) = (Density ÷ Count) × Width × 0.001367</div>
            <div>Warp/Weft Kgs = Total Lbs ÷ 2.2046</div>
            <div>Rate/Lb = Rate per Carton ÷ Carton Wt</div>
            <div>Cost/Mtr = Rate/Lb × Wt/Mtr</div>
            <div>Conversion Cost = Conv/Pick × Weft Density</div>
            <div className="font-bold">Final Rate/Mtr = Warp Cost + Weft Cost + Conversion</div>
          </div>,
        ]}
        onReset={reset}
      />

      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-5">
        {/* Inputs (3/5) */}
        <div className="space-y-5 lg:col-span-3">
          <FCEInputGroup title="Weave Configuration" accent={accent}>
            {input("warpDensity", "Warp Density (threads/in)", "e.g. 60")}
            {input("weftDensity", "Weft Density / Picks/in", "e.g. 56")}
            {input("warpCount", "Warp Count (Ne)", "e.g. 20")}
            {input("weftCount", "Weft Count (Ne)", "e.g. 16")}
          </FCEInputGroup>

          <FCEInputGroup title="Order Requirements" accent={accent}>
            {input("reqMeters", "Required Meters", "e.g. 5000")}
            {input("reqWidth", "Required Width (inches)", "e.g. 63")}
          </FCEInputGroup>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FCEInputGroup title="Warp — Carton / Bora" accent={accent}>
              {input("warpRate", "Rate per Carton (PKR)", "e.g. 12000")}
              {input("warpCartonWt", "Carton Weight (Lbs)", "e.g. 100")}
            </FCEInputGroup>
            <FCEInputGroup title="Weft — Carton / Bora" accent={accent}>
              {input("weftRate", "Rate per Carton (PKR)", "e.g. 10500")}
              {input("weftCartonWt", "Carton Weight (Lbs)", "e.g. 100")}
            </FCEInputGroup>
          </div>

          <div className="sm:max-w-[50%]">
            <FCEInputGroup title="Conversion" accent={accent}>
              {input("convPerPick", "Conversion per Pick (PKR)", "e.g. 0.08")}
              <div />
            </FCEInputGroup>
          </div>

          {error ? <ErrorBox>⚠ {error}</ErrorBox> : null}
          {!result && !error ? (
            <div className="rounded-xl border border-hairline bg-canvas px-4 py-2.5 text-[0.85rem] text-ink-soft">
              Fill all fields — results update live
            </div>
          ) : null}
        </div>

        {/* Costing Summary (2/5) */}
        <div className="space-y-3 lg:col-span-2">
          <div className={cn("text-[0.72rem] font-bold uppercase tracking-[0.16em]", accent.text)}>Costing Summary</div>

          <FCEStepBox num={1} title="Weight Analysis" accent={accent}>
            <FCERow label="Warp Wt / Mtr" value={dp(result?.warpWtMtr)} unit="lbs" />
            <FCERow label="Weft Wt / Mtr" value={dp(result?.weftWtMtr)} unit="lbs" />
            <div className="my-1.5 border-t border-hairline" />
            <FCERow label="Total Warp Lbs" value={dp2(result?.totalWarpLbs)} unit="lbs" />
            <FCERow label="Total Weft Lbs" value={dp2(result?.totalWeftLbs)} unit="lbs" />
          </FCEStepBox>

          <FCEStepBox num={2} title="Material Bags" accent={accent}>
            <div className="flex gap-3">
              <FCEMaterialBlock label="Warp" kgs={result ? dp2(result.warpKgs) : null} bags={result ? dp2(result.warpBags) : null} accent={accent} />
              <FCEMaterialBlock label="Weft" kgs={result ? dp2(result.weftKgs) : null} bags={result ? dp2(result.weftBags) : null} accent={accent} />
            </div>
          </FCEStepBox>

          <FCEStepBox num={3} title="Rate Breakdown" accent={accent}>
            <FCERow label="Warp Rate / Lb" value={dp(result?.warpRateLb)} unit="PKR" />
            <FCERow label="Weft Rate / Lb" value={dp(result?.weftRateLb)} unit="PKR" />
            <div className="my-1.5 border-t border-hairline" />
            <FCERow label="Warp Cost / Mtr" value={dp(result?.warpCostMtr)} unit="PKR" />
            <FCERow label="Weft Cost / Mtr" value={dp(result?.weftCostMtr)} unit="PKR" />
            <FCERow label="Conversion Cost" value={dp(result?.convCost)} unit="PKR" />
          </FCEStepBox>

          <div className={cn("space-y-3 rounded-2xl p-4", accent.soft)}>
            <div className={cn("text-[0.72rem] font-bold uppercase tracking-[0.16em]", accent.text)}>Step 4 — Final</div>
            <div className="space-y-0.5">
              <div className="text-[0.72rem] font-semibold uppercase tracking-wider text-ink-soft">Rate / Metre</div>
              <div className={cn("text-[1.9rem] font-bold leading-none tabular-nums", result ? "text-ink" : "text-ink-soft opacity-30")}>
                {result ? dp(result.finalRate) : "—"}
              </div>
              <div className="text-[0.75rem] text-ink-soft">PKR per metre</div>
            </div>
            <div className="border-t border-ink/10" />
            <div className="space-y-0.5">
              <div className="text-[0.72rem] font-semibold uppercase tracking-wider text-ink-soft">Total Order Price</div>
              <div className={cn("break-words text-[1.5rem] font-bold leading-none tabular-nums", result ? "text-ink" : "text-ink-soft opacity-30")}>
                {result ? pkr(result.totalPrice) : "—"}
              </div>
              {result ? (
                <div className="text-[0.75rem] text-ink-soft">
                  {dp(result.finalRate)} × {form.reqMeters} m
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ---------- Knitted Product Costing Engine ---------- */

interface KnitRow {
  label: string;
  price: string;
  weight: string;
  blend: string;
}
const EMPTY_ROW: KnitRow = { label: "", price: "", weight: "", blend: "" };
const DEFAULT_ROWS: KnitRow[] = [
  { ...EMPTY_ROW, label: "Type 1: Cotton" },
  { ...EMPTY_ROW, label: "Type 2: Polyester" },
];

export function KnittedCostingCard({ accent }: { accent: Accent }) {
  const [rows, setRows] = useState<KnitRow[]>(DEFAULT_ROWS.map((r) => ({ ...r })));

  function setField(idx: number, field: keyof KnitRow, value: string) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }
  function reset() {
    setRows(DEFAULT_ROWS.map((r) => ({ ...r })));
  }

  const computed = rows.map((r) => calcKnittedRow(r));
  const totalCost = calcTotalBlendedCost(computed);
  const b1 = parseFloat(rows[0].blend) || 0;
  const b2 = parseFloat(rows[1].blend) || 0;
  const bothBlendEntered = rows[0].blend !== "" && rows[1].blend !== "";
  const blendValid = Math.abs(b1 + b2 - 100) < 0.01;
  const showBlendWarning = bothBlendEntered && !blendValid;
  const blendTotal = Math.round((b1 + b2) * 100) / 100;

  const fmt2 = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt4 = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });

  return (
    <Card className="col-span-full overflow-hidden">
      <ToolHeader
        title="Knitted Product Costing Engine"
        accent={accent}
        live
        lines={["Cost/KG = Price ÷ Weight", "Per KG Usage = Cost/KG × (Blend% ÷ 100)", "Total Blended Cost = Σ Per KG Usage"]}
        onReset={reset}
        resetTitle="Reset all"
      />
      <div className="overflow-x-auto p-5">
        <table className="w-full min-w-[700px] border-collapse text-[0.9rem]">
          <thead>
            <tr className="border-b border-hairline">
              {["Fabric Type", "Price (Bora/Carton)", "Weight (KG)", "Cost per KG", "Blend %", "Per KG Usage Rate"].map((h) => (
                <th key={h} className="px-3 py-2.5 text-left text-[0.72rem] font-semibold uppercase tracking-wider text-ink-soft">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => {
              const c = computed[idx];
              return (
                <tr key={idx} className="border-b border-hairline">
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      className="field min-w-[9rem] font-medium"
                      value={row.label}
                      onChange={(e) => setField(idx, "label", e.target.value)}
                      placeholder={`Type ${idx + 1}: Fabric`}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[0.8rem] text-ink-soft">Rs.</span>
                      <input type="number" min="0" step="any" className={cn(numInput, "min-w-[7rem]")} placeholder="0" value={row.price} onChange={(e) => setField(idx, "price", e.target.value)} onFocus={selectOnFocus} />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <input type="number" min="0" step="any" className={cn(numInput, "min-w-[6rem]")} placeholder="0" value={row.weight} onChange={(e) => setField(idx, "weight", e.target.value)} onFocus={selectOnFocus} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <span className={cn("text-[0.85rem] font-semibold tabular-nums", c.costPerKg > 0 ? accent.text : "text-ink-soft opacity-40")}>
                      {c.costPerKg > 0 ? `Rs. ${fmt2(c.costPerKg)}` : "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        className={cn(numInput, "min-w-[5rem]", showBlendWarning && "!border-danger-ink")}
                        placeholder="0"
                        value={row.blend}
                        onChange={(e) => setField(idx, "blend", e.target.value)}
                        onFocus={selectOnFocus}
                      />
                      <span className="text-[0.85rem] font-semibold text-ink-soft">%</span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">
                    <span className={cn("text-[0.95rem] font-semibold tabular-nums", c.usageRate > 0 ? "text-ink" : "text-ink-soft opacity-40")}>
                      {c.usageRate > 0 ? `Rs. ${fmt4(c.usageRate)}` : "—"}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className={accent.soft}>
              <td colSpan={5} className="px-3 py-3.5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className={cn("text-[0.78rem] font-bold uppercase tracking-wider", accent.text)}>Total Blended Cost / KG</span>
                  {bothBlendEntered ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[0.72rem] font-semibold",
                        blendValid ? "bg-surface text-positive" : "bg-surface text-danger-ink",
                      )}
                    >
                      {blendValid ? "Blend ✓ 100%" : `Blend = ${blendTotal}% — must total 100%`}
                    </span>
                  ) : null}
                </div>
              </td>
              <td className="whitespace-nowrap px-3 py-3.5 text-right">
                <span className="text-[1.25rem] font-bold tabular-nums text-ink">{totalCost > 0 ? `Rs. ${fmt2(totalCost)}` : "—"}</span>
              </td>
            </tr>
          </tfoot>
        </table>

        {showBlendWarning ? (
          <div className="mt-3">
            <ErrorBox>⚠ Blend must total 100% — currently {blendTotal}%</ErrorBox>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/* ---------- Denier → Cotton Count (Ne) ---------- */

export function DenierConverterCard({ accent }: { accent: Accent }) {
  const [input, setInput] = useState("");
  const [result, setResult] = useState<DenierLookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [showTable, setShowTable] = useState(false);

  function lookup(e: FormEvent) {
    e.preventDefault();
    const val = parseFloat(input);
    if (!val || val <= 0) {
      setError("Enter a valid positive denier number");
      return;
    }
    setResult(null);
    setError(null);
    try {
      setResult(lookupDenierCount(val));
    } catch (err) {
      setError((err as Error).message || "Lookup failed");
    }
  }

  function toggleTable() {
    if (loaded) {
      setShowTable((v) => !v);
      return;
    }
    setLoaded(true);
    setShowTable(true);
  }

  return (
    <div className="col-span-full space-y-4">
      <Card className="overflow-hidden">
        <ToolHeader title="Denier → Cotton Count (Ne)" accent={accent} lines={["Ne = 5315 ÷ Denier"]} />
        <div className="space-y-4 p-5">
          <form onSubmit={lookup} className="flex flex-wrap items-end gap-3">
            <label className="block min-w-[12rem] flex-1">
              <Label>Denier (D)</Label>
              <input
                type="number"
                min="0.01"
                step="any"
                className="field font-mono text-[1.05rem]"
                placeholder="e.g. 75"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  setResult(null);
                  setError(null);
                }}
              />
            </label>
            <Button type="submit" variant="primary">
              <ArrowRight size={15} /> Convert
            </Button>
          </form>

          {error ? <ErrorBox>{error}</ErrorBox> : null}

          {result ? (
            <div className={cn("space-y-2 rounded-2xl p-5", accent.soft)}>
              <div className={cn("text-[0.72rem] font-bold uppercase tracking-wider", accent.text)}>Cotton Count (Ne)</div>
              <div className="text-[2.6rem] font-bold leading-none tabular-nums text-ink">{result.cotton_count.toFixed(2)}</div>
              <div className="flex flex-wrap items-center gap-2 text-[0.9rem] text-ink-soft">
                {result.denier} Denier = <span className="font-semibold text-ink">{result.cotton_count.toFixed(2)} Ne</span>
                {result.source === "table" ? (
                  <span className={cn("rounded-md bg-surface px-2 py-0.5 text-[0.75rem] font-medium", accent.text)}>exact (table)</span>
                ) : (
                  <span className="rounded-md border border-hairline bg-surface px-2 py-0.5 text-[0.75rem] text-ink-soft">via formula</span>
                )}
              </div>
              {result.source === "formula" && (result.nearest_lower || result.nearest_upper) ? (
                <div className="mt-1 flex flex-wrap items-center gap-4 border-t border-ink/10 pt-2 text-[0.8rem] text-ink-soft">
                  {result.nearest_lower ? (
                    <span>
                      Below:{" "}
                      <span className="font-mono text-ink">
                        {result.nearest_lower.denier}D = {result.nearest_lower.count} Ne
                      </span>
                    </span>
                  ) : null}
                  {result.nearest_lower && result.nearest_upper ? <span className="opacity-30">|</span> : null}
                  {result.nearest_upper ? (
                    <span>
                      Above:{" "}
                      <span className="font-mono text-ink">
                        {result.nearest_upper.denier}D = {result.nearest_upper.count} Ne
                      </span>
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <button type="button" onClick={toggleTable} className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-canvas">
          <FlaskConical size={16} className={cn("shrink-0", accent.text)} />
          <span className="text-[0.95rem] font-semibold text-ink">Full Denier → Cotton Count Reference Table</span>
          <span className="ml-auto text-[0.8rem] text-ink-soft">{loaded ? `${DENIER_TO_COUNT.length} entries` : "click to load"}</span>
          {showTable ? <ChevronUp size={16} className="shrink-0 text-ink-soft" /> : <ChevronDown size={16} className="shrink-0 text-ink-soft" />}
        </button>
        {showTable ? (
          <div className="max-h-[480px] overflow-y-auto border-t border-hairline">
            <table className="w-full">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                  <th className="w-1/2 px-5 py-3 text-left font-medium">Denier (D)</th>
                  <th className="w-1/2 px-5 py-3 text-right font-medium">Cotton Count (Ne)</th>
                </tr>
              </thead>
              <tbody>
                {DENIER_TO_COUNT.map((row) => {
                  const hi = !!result && row.denier === result.denier;
                  return (
                    <tr key={row.denier} className={cn("border-b border-hairline last:border-0", hi ? accent.soft : "hover:bg-canvas")}>
                      <td className={cn("px-5 py-2.5 font-mono text-[0.88rem]", hi ? cn("font-bold", accent.text) : "text-ink")}>
                        {row.denier.toLocaleString()}
                      </td>
                      <td className={cn("px-5 py-2.5 text-right font-mono text-[0.88rem]", hi ? cn("font-bold", accent.text) : "text-ink-soft")}>
                        {row.count.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

/* ---------- Generic formula card ---------- */

export function FormulaCard({ formula, accent }: { formula: GenericFormula; accent: Accent }) {
  const [values, setValues] = useState<FormulaValues>({});
  const [result, setResult] = useState<{ result: string; unit: string } | null>(null);
  const [error, setError] = useState("");

  function calculate() {
    setError("");
    try {
      for (const f of formula.fields) {
        if (!values[f.key] || isNaN(parseFloat(values[f.key]))) {
          setError(`Please enter a valid number for "${f.label}"`);
          return;
        }
      }
      const res = formula.calc(values);
      if (isNaN(parseFloat(res.result))) throw new Error("Invalid result");
      setResult(res);
    } catch {
      setError("Check your inputs and try again.");
    }
  }

  function reset() {
    setValues({});
    setResult(null);
    setError("");
  }

  return (
    <Card className="flex flex-col overflow-hidden">
      <ToolHeader title={formula.name} accent={accent} lines={[formula.formula]} />
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {formula.fields.map((f) => (
            <label key={f.key} className="block">
              <Label>{f.label}</Label>
              <input
                type="number"
                className="field"
                placeholder={f.placeholder}
                value={values[f.key] || ""}
                onChange={(e) => {
                  const v = e.target.value;
                  setValues((prev) => ({ ...prev, [f.key]: v }));
                  setResult(null);
                  setError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") calculate();
                }}
              />
            </label>
          ))}
        </div>

        {error ? <ErrorBox>{error}</ErrorBox> : null}

        {result ? (
          <div className={cn("flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3", accent.soft)}>
            <div className="min-w-0">
              <div className={cn("mb-0.5 text-[0.72rem] font-bold uppercase tracking-wider", accent.text)}>Result</div>
              <div className="break-all text-[1.6rem] font-bold tabular-nums tracking-tight text-ink">{result.result}</div>
            </div>
            <div className="ml-1 text-[0.9rem] font-medium text-ink-soft">{result.unit}</div>
          </div>
        ) : null}

        <div className="mt-auto flex gap-2 pt-1">
          <Button variant="primary" className="flex-1" onClick={calculate}>
            <Calculator size={15} /> Calculate
          </Button>
          <Button className="px-3" onClick={reset} title="Reset" aria-label="Reset">
            <RefreshCw size={15} />
          </Button>
        </div>
      </div>
    </Card>
  );
}
