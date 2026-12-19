"use client";

import { useState } from "react";
import { DollarSign, Percent, Ruler, Weight, type LucideIcon } from "lucide-react";
import { PageHeader, cn } from "@/components/ui";
import { CATEGORIES, type CategoryKey } from "@/lib/formulae/definitions";
import {
  ACCENTS,
  DenierConverterCard,
  FabricCostingEngineCard,
  FabricGSMCard,
  FormulaCard,
  KnittedCostingCard,
  TowelGSMCard,
} from "@/components/formulae/FormulaeTools";

const CATEGORY_ICONS: Record<CategoryKey, LucideIcon> = {
  fabric: Weight,
  costing: DollarSign,
  production: Percent,
  measurements: Ruler,
};

export default function FormulaePage() {
  const [activeCategory, setActiveCategory] = useState<CategoryKey>("fabric");
  const cat = CATEGORIES.find((c) => c.key === activeCategory) || CATEGORIES[0];
  const accent = ACCENTS[cat.key];
  const CatIcon = CATEGORY_ICONS[cat.key];

  return (
    <div>
      <PageHeader title="Formulae" description="Textile, costing, production and unit conversion calculators." />

      {/* Category tabs */}
      <div className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex w-max gap-1 rounded-full border border-hairline bg-surface p-1">
          {CATEGORIES.map((c) => {
            const Icon = CATEGORY_ICONS[c.key];
            const active = activeCategory === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setActiveCategory(c.key)}
                className={cn(
                  "flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[0.85rem] font-medium transition-colors",
                  active ? "bg-lime text-ink" : "text-ink-soft hover:bg-canvas hover:text-ink",
                )}
              >
                <Icon size={15} />
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section header */}
      <div className="mb-5 flex items-center gap-3">
        <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", accent.soft, accent.text)}>
          <CatIcon size={19} />
        </span>
        <div>
          <h2 className="text-[1.125rem] font-semibold tracking-tight text-ink">{cat.label}</h2>
          <p className="text-[0.9rem] text-ink-soft">{cat.formulae.length} formulae — enter values and press Calculate</p>
        </div>
      </div>

      {/* Formula grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {cat.formulae.map((f) => {
          switch (f.kind) {
            case "fabricCosting":
              return <FabricCostingEngineCard key={f.name} accent={accent} />;
            case "towelGSM":
              return <TowelGSMCard key={f.name} accent={accent} />;
            case "fabricGSM":
              return <FabricGSMCard key={f.name} accent={accent} />;
            case "knittedCosting":
              return <KnittedCostingCard key={f.name} accent={accent} />;
            case "denier":
              return <DenierConverterCard key={f.name} accent={accent} />;
            default:
              return <FormulaCard key={f.name} formula={f} accent={accent} />;
          }
        })}
      </div>
    </div>
  );
}
