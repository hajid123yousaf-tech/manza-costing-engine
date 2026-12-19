/**
 * Formulae module — the 4 categories and 18 tools, in the same order as the
 * old Manza ERP `Formulae.jsx`. Generic tools carry their fields and `calc`
 * exactly as ported (toFixed / toLocaleString / Math.floor unchanged); the
 * five special tools are marked by `kind` and rendered by dedicated cards.
 */

export type CategoryKey = "fabric" | "costing" | "production" | "measurements";

export interface FormulaField {
  key: string;
  label: string;
  placeholder: string;
}

export type FormulaValues = Record<string, string>;

export interface GenericFormula {
  kind: "generic";
  name: string;
  formula: string;
  fields: FormulaField[];
  calc: (values: FormulaValues) => { result: string; unit: string };
}

export interface SpecialFormula {
  kind: "fabricCosting" | "towelGSM" | "fabricGSM" | "knittedCosting" | "denier";
  name: string;
}

export type FormulaDef = GenericFormula | SpecialFormula;

export interface FormulaCategory {
  key: CategoryKey;
  label: string;
  formulae: FormulaDef[];
}

const pf = (v: string | undefined) => parseFloat(v as string);

export const CATEGORIES: FormulaCategory[] = [
  {
    key: "fabric",
    label: "Fabric & GSM",
    formulae: [
      { kind: "fabricCosting", name: "Fabric Costing & Conversion Engine" },
      { kind: "towelGSM", name: "Towel GSM Calculator" },
      { kind: "fabricGSM", name: "Fabric GSM Calculator" },
      { kind: "knittedCosting", name: "Knitted Product Costing Engine" },
      { kind: "denier", name: "Denier → Cotton Count (Ne)" },
      {
        kind: "generic",
        name: "Fabric Shrinkage %",
        formula: "Shrinkage % = ((Original − After Wash) ÷ Original) × 100",
        fields: [
          { key: "original", label: "Original Length (cm)", placeholder: "e.g. 100" },
          { key: "after", label: "After Wash Length (cm)", placeholder: "e.g. 96" },
        ],
        calc: ({ original, after }) => {
          const r = ((pf(original) - pf(after)) / pf(original)) * 100;
          return { result: r.toFixed(2), unit: "% shrinkage" };
        },
      },
    ],
  },
  {
    key: "costing",
    label: "Costing & Pricing",
    formulae: [
      {
        kind: "generic",
        name: "Cost of Goods Manufactured (COGM)",
        formula: "COGM = Raw Material + Direct Labour + Factory Overhead",
        fields: [
          { key: "material", label: "Raw Material (PKR)", placeholder: "e.g. 50000" },
          { key: "labour", label: "Direct Labour (PKR)", placeholder: "e.g. 20000" },
          { key: "overhead", label: "Factory Overhead (PKR)", placeholder: "e.g. 10000" },
        ],
        calc: ({ material, labour, overhead }) => {
          const r = pf(material) + pf(labour) + pf(overhead);
          return { result: r.toLocaleString(), unit: "PKR" };
        },
      },
      {
        kind: "generic",
        name: "Selling Price with Margin",
        formula: "Selling Price = Cost ÷ (1 − Margin %)",
        fields: [
          { key: "cost", label: "Cost Price (PKR)", placeholder: "e.g. 800" },
          { key: "margin", label: "Required Margin (%)", placeholder: "e.g. 25" },
        ],
        calc: ({ cost, margin }) => {
          const r = pf(cost) / (1 - pf(margin) / 100);
          return { result: r.toFixed(2), unit: "PKR" };
        },
      },
      {
        kind: "generic",
        name: "Profit Margin %",
        formula: "Margin % = ((Selling − Cost) ÷ Selling) × 100",
        fields: [
          { key: "selling", label: "Selling Price (PKR)", placeholder: "e.g. 1000" },
          { key: "cost", label: "Cost Price (PKR)", placeholder: "e.g. 750" },
        ],
        calc: ({ selling, cost }) => {
          const r = ((pf(selling) - pf(cost)) / pf(selling)) * 100;
          return { result: r.toFixed(2), unit: "% margin" };
        },
      },
      {
        kind: "generic",
        name: "USD → PKR Conversion",
        formula: "PKR Amount = USD Amount × Exchange Rate",
        fields: [
          { key: "usd", label: "Amount (USD)", placeholder: "e.g. 5000" },
          { key: "rate", label: "Exchange Rate (PKR/$)", placeholder: "e.g. 278.50" },
        ],
        calc: ({ usd, rate }) => {
          const r = pf(usd) * pf(rate);
          return { result: r.toLocaleString("en-PK", { maximumFractionDigits: 2 }), unit: "PKR" };
        },
      },
    ],
  },
  {
    key: "production",
    label: "Production & Efficiency",
    formulae: [
      {
        kind: "generic",
        name: "Line Efficiency %",
        formula: "Efficiency % = (Total Minutes Produced ÷ Total Minutes Available) × 100",
        fields: [
          { key: "produced", label: "Total Minutes Produced", placeholder: "e.g. 4800" },
          { key: "available", label: "Total Minutes Available", placeholder: "e.g. 6000" },
        ],
        calc: ({ produced, available }) => {
          const r = (pf(produced) / pf(available)) * 100;
          return { result: r.toFixed(2), unit: "% efficiency" };
        },
      },
      {
        kind: "generic",
        name: "Defect Rate (DHU)",
        formula: "DHU = (Total Defects ÷ Total Pieces Checked) × 100",
        fields: [
          { key: "defects", label: "Total Defects", placeholder: "e.g. 12" },
          { key: "checked", label: "Total Pieces Checked", placeholder: "e.g. 500" },
        ],
        calc: ({ defects, checked }) => {
          const r = (pf(defects) / pf(checked)) * 100;
          return { result: r.toFixed(2), unit: "DHU %" };
        },
      },
      {
        kind: "generic",
        name: "Daily Production Target",
        formula: "Target = (Working Minutes × Efficiency %) ÷ SAM",
        fields: [
          { key: "minutes", label: "Working Minutes / Day", placeholder: "e.g. 480" },
          { key: "efficiency", label: "Efficiency (%)", placeholder: "e.g. 75" },
          { key: "sam", label: "SAM (minutes)", placeholder: "e.g. 12" },
        ],
        calc: ({ minutes, efficiency, sam }) => {
          const r = (pf(minutes) * (pf(efficiency) / 100)) / pf(sam);
          return { result: Math.floor(r).toLocaleString(), unit: "pieces / day" };
        },
      },
      {
        kind: "generic",
        name: "Wastage %",
        formula: "Wastage % = (Wastage Qty ÷ Input Qty) × 100",
        fields: [
          { key: "wastage", label: "Wastage Quantity", placeholder: "e.g. 50" },
          { key: "input", label: "Input Quantity", placeholder: "e.g. 1000" },
        ],
        calc: ({ wastage, input }) => {
          const r = (pf(wastage) / pf(input)) * 100;
          return { result: r.toFixed(2), unit: "% wastage" };
        },
      },
    ],
  },
  {
    key: "measurements",
    label: "Unit Conversions",
    formulae: [
      {
        kind: "generic",
        name: "Yards → Metres",
        formula: "Metres = Yards × 0.9144",
        fields: [{ key: "yards", label: "Yards", placeholder: "e.g. 100" }],
        calc: ({ yards }) => ({ result: (pf(yards) * 0.9144).toFixed(3), unit: "metres" }),
      },
      {
        kind: "generic",
        name: "Metres → Yards",
        formula: "Yards = Metres × 1.09361",
        fields: [{ key: "metres", label: "Metres", placeholder: "e.g. 100" }],
        calc: ({ metres }) => ({ result: (pf(metres) * 1.09361).toFixed(3), unit: "yards" }),
      },
      {
        kind: "generic",
        name: "Kg → Lbs",
        formula: "Lbs = Kg × 2.20462",
        fields: [{ key: "kg", label: "Kilograms", placeholder: "e.g. 50" }],
        calc: ({ kg }) => ({ result: (pf(kg) * 2.20462).toFixed(3), unit: "lbs" }),
      },
      {
        kind: "generic",
        name: "Lbs → Kg",
        formula: "Kg = Lbs × 0.453592",
        fields: [{ key: "lbs", label: "Pounds (lbs)", placeholder: "e.g. 110" }],
        calc: ({ lbs }) => ({ result: (pf(lbs) * 0.453592).toFixed(3), unit: "kg" }),
      },
    ],
  },
];
