"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useParams } from "next/navigation";
import { Printer, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { computeSizeCost, rateForCurrency, sumRates, type CalcItem, type FabricCategoryCost } from "@/lib/costing";
import type { FabricType, Size } from "@/lib/types";
import { Button, ButtonLink, Card, ErrorNote, Field, Spinner } from "@/components/ui";

interface QuoteRow {
  sizeId: string;
  size: string;
  /** Final selling price per piece in USD — the sheet's per-size total. */
  usd: number;
}

/** One cost sheet's sizes on the quotation, with its own freight and insurance. */
interface QuoteProduct {
  sheetId: string;
  sheetTitle: string;
  customerName: string;
  item: string;
  rows: QuoteRow[];
  freight: string;
  insurance: string;
}

type PriceTerm = "FOB" | "CNF" | "CIF";
const PRICE_TERMS: PriceTerm[] = ["FOB", "CNF", "CIF"];
const ORIGIN_PORT = "Karachi";

const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const toNum = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);

/** Two decimals, or three when the price has a third decimal. */
function usdFormat(n: number, grouping: boolean): string {
  const r3 = Math.round(n * 1000) / 1000;
  const decimals = Math.abs(r3 * 100 - Math.round(r3 * 100)) > 1e-6 ? 3 : 2;
  return r3.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping });
}
/** Plain number for the price input. */
const usdDigits = (n: number) => usdFormat(n, false);
const usdText = (n: number) => `USD ${usdFormat(n, true)}`;

/**
 * Loads one saved cost sheet's sizes and final per-size price in USD, with the
 * same queries and computeSizeCost calculation as the cost sheet editor.
 */
async function loadSheetQuote(sheetId: string, usdRate: number): Promise<QuoteProduct> {
  const [sheetRes, sizeRes, rmRes, consRes, itemRes] = await Promise.all([
    supabase.from("cost_sheets").select("title, customer_name").eq("id", sheetId).single(),
    supabase.from("sizes").select("*").eq("cost_sheet_id", sheetId).eq("is_active", true).order("sort_order", { ascending: true }),
    supabase.from("cost_sheet_raw_materials").select("rate, fabric_type").eq("cost_sheet_id", sheetId),
    supabase.from("cost_sheet_fabric_consumption").select("fabric_type, size_id, consumption").eq("cost_sheet_id", sheetId),
    supabase.from("cost_sheet_items").select("*").eq("cost_sheet_id", sheetId).order("sort_order", { ascending: true }),
  ]);
  const err = sheetRes.error || sizeRes.error || rmRes.error || consRes.error || itemRes.error;
  if (err || !sheetRes.data) throw new Error(err?.message ?? "Cost sheet not found.");

  const items = itemRes.data ?? [];
  const itemIds = items.map((i) => i.id as string);
  const sizeRateRes = itemIds.length
    ? await supabase.from("cost_sheet_item_size_rates").select("cost_sheet_item_id, size_id, rate").in("cost_sheet_item_id", itemIds)
    : { data: [] as { cost_sheet_item_id: string; size_id: string; rate: number }[], error: null };
  const sizeRatesByItem = new Map<string, Record<string, number>>();
  for (const r of sizeRateRes.data ?? []) {
    const map = sizeRatesByItem.get(r.cost_sheet_item_id) ?? {};
    map[r.size_id] = Number(r.rate);
    sizeRatesByItem.set(r.cost_sheet_item_id, map);
  }
  const calcItems: CalcItem[] = items.map((i, index) => ({
    id: i.id,
    name: i.name,
    unit: i.unit,
    rate: Number(i.rate),
    sort_order: index,
    variesBySize: Boolean(i.varies_by_size),
    sizeRates: sizeRatesByItem.get(i.id) ?? {},
  }));
  const category = (type: FabricType): FabricCategoryCost => {
    const consumption: Record<string, number> = {};
    for (const c of consRes.data ?? []) if (c.fabric_type === type) consumption[c.size_id] = Number(c.consumption);
    return { totalPerUnit: sumRates((rmRes.data ?? []).filter((r) => r.fabric_type === type)), consumption };
  };
  const imported = category("imported");
  const local = category("local");

  // Item name: the product fetched into the sheet's value-add section.
  const productIds = [...new Set(items.map((i) => i.source_item_id as string | null).filter((x): x is string => !!x))];
  let item = sheetRes.data.title as string;
  if (productIds.length) {
    const { data: prods } = await supabase.from("products").select("id, name").in("id", productIds);
    const names = (prods ?? []).map((p) => p.name as string);
    if (names.length) item = names.join(" / ");
  }

  return {
    sheetId,
    sheetTitle: sheetRes.data.title as string,
    customerName: (sheetRes.data.customer_name as string | null) ?? "",
    item,
    rows: ((sizeRes.data ?? []) as Size[]).map((s) => ({
      sizeId: s.id,
      size: s.name,
      usd: computeSizeCost(s.id, imported, local, calcItems, usdRate).totalDisplay,
    })),
    freight: "0",
    insurance: "0",
  };
}

/**
 * Customer quotation from saved cost sheets. The price per size is the same
 * computeSizeCost total the cost sheet shows (fabric + every value-add item),
 * converted to USD, plus freight (CNF) or freight + insurance (CIF). Only the
 * final price is shown — never cost, profit, commission, freight or insurance.
 */
export default function QuotationPage() {
  const { id } = useParams<{ id: string }>();
  const { role } = useAuth();
  const [usdRate, setUsdRate] = useState<number | null>(null);
  const [products, setProducts] = useState<QuoteProduct[] | null>(null);
  const [sheets, setSheets] = useState<{ id: string; serial_number: number; title: string }[]>([]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customer, setCustomer] = useState("");
  const [fabricText, setFabricText] = useState<Record<string, string>>({});
  /** Typed prices, keyed by row; a row without one shows the calculated price. */
  const [priceText, setPriceText] = useState<Record<string, string>>({});
  const [term, setTerm] = useState<PriceTerm>("FOB");
  const [port, setPort] = useState("");
  const [today] = useState(() => new Date());
  const validUntil = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 15);

  useEffect(() => {
    if (role !== "owner") return;
    void (async () => {
      const [rateRes, sheetsRes] = await Promise.all([
        supabase.from("exchange_rates").select("currency_code, rate_to_pkr"),
        supabase.from("cost_sheets").select("id, serial_number, title").order("serial_number", { ascending: false }),
      ]);
      if (rateRes.error || sheetsRes.error) {
        setError(rateRes.error?.message ?? sheetsRes.error?.message ?? "Failed to load.");
        return;
      }
      const rates = (rateRes.data ?? []).map((r) => ({ currency_code: r.currency_code as string, rate_to_pkr: Number(r.rate_to_pkr) }));
      if (!rates.some((r) => r.currency_code === "USD" && r.rate_to_pkr > 0)) {
        setError("No USD exchange rate is set, so USD prices cannot be shown. Set it in the cost sheet's Exchange rates panel.");
        return;
      }
      const rate = rateForCurrency(rates, "USD");
      setSheets((sheetsRes.data ?? []) as { id: string; serial_number: number; title: string }[]);
      try {
        const first = await loadSheetQuote(id, rate);
        setUsdRate(rate);
        setProducts([first]);
        setCustomer(first.customerName);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Cost sheet not found.");
      }
    })();
  }, [id, role]);

  async function addProduct(sheetId: string) {
    if (!sheetId || !usdRate) return;
    setAdding(true);
    setError(null);
    try {
      const p = await loadSheetQuote(sheetId, usdRate);
      setProducts((list) => [...(list ?? []), p]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add that cost sheet.");
    }
    setAdding(false);
  }

  function patchProduct(sheetId: string, patch: Partial<QuoteProduct>) {
    setProducts((list) => (list ?? []).map((p) => (p.sheetId === sheetId ? { ...p, ...patch } : p)));
  }

  if (role !== "owner") return null;

  const usesFreight = term !== "FOB";
  const place = term === "FOB" ? ORIGIN_PORT : port.trim() || "destination port";
  const rowKey = (p: QuoteProduct, r: QuoteRow) => `${p.sheetId}:${r.sizeId}`;
  /** Sheet price + freight (CNF, CIF) + insurance (CIF). */
  const calcPrice = (p: QuoteProduct, r: QuoteRow) =>
    r.usd + (usesFreight ? toNum(p.freight) : 0) + (term === "CIF" ? toNum(p.insurance) : 0);
  const lines = (products ?? []).flatMap((p) => p.rows.map((r) => ({ p, r, key: rowKey(p, r) })));
  const availableSheets = sheets.filter((s) => !(products ?? []).some((p) => p.sheetId === s.id));

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-[1.4rem] font-semibold text-ink">Quotation</h1>
          {products?.[0] ? <p className="text-[0.88rem] text-ink-soft">{products[0].sheetTitle}</p> : null}
        </div>
        <div className="flex gap-2">
          <ButtonLink href={`/costing-hub/sheets/${id}`} variant="ghost">
            Back to cost sheet
          </ButtonLink>
          <Button variant="primary" disabled={!products} onClick={() => window.print()}>
            <Printer size={16} /> Print
          </Button>
        </div>
      </div>
      {error ? (
        <div className="print:hidden">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {products ? (
        <Card className="mb-5 p-5 print:hidden">
          <div className="mb-4 flex flex-wrap items-end gap-4">
            <div className="w-[9rem]">
              <Field label="Price terms">
                <select className="field" value={term} onChange={(e) => setTerm(e.target.value as PriceTerm)}>
                  {PRICE_TERMS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="w-[9rem]">
              <Field label="Origin">
                <input className="field" value={ORIGIN_PORT} disabled />
              </Field>
            </div>
            {usesFreight ? (
              <div className="w-[14rem]">
                <Field label="Destination port">
                  <input className="field" value={port} onChange={(e) => setPort(e.target.value)} placeholder="e.g. New York" />
                </Field>
              </div>
            ) : null}
            <div className="w-[18rem]">
              <Field label="Add product">
                <select
                  className="field"
                  value=""
                  disabled={adding || availableSheets.length === 0}
                  onChange={(e) => void addProduct(e.target.value)}
                >
                  <option value="">{adding ? "Adding…" : "Choose a cost sheet…"}</option>
                  {availableSheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      #{s.serial_number} {s.title}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {products.map((p, i) => (
              <div key={p.sheetId} className="flex flex-wrap items-end gap-3 rounded-xl border border-hairline bg-canvas p-3">
                <div className="min-w-[12rem] flex-1">
                  <p className="text-[0.9rem] font-medium text-ink">{p.item}</p>
                  <p className="text-[0.78rem] text-ink-soft">
                    {p.sheetTitle} · {p.rows.length} size{p.rows.length === 1 ? "" : "s"}
                  </p>
                </div>
                {usesFreight ? (
                  <div className="w-[11rem]">
                    <Field label="Freight per piece (USD)">
                      <input
                        type="number"
                        step="0.001"
                        className="field"
                        value={p.freight}
                        onChange={(e) => patchProduct(p.sheetId, { freight: e.target.value })}
                      />
                    </Field>
                  </div>
                ) : null}
                {term === "CIF" ? (
                  <div className="w-[11rem]">
                    <Field label="Insurance per piece (USD)">
                      <input
                        type="number"
                        step="0.001"
                        className="field"
                        value={p.insurance}
                        onChange={(e) => patchProduct(p.sheetId, { insurance: e.target.value })}
                      />
                    </Field>
                  </div>
                ) : null}
                {i > 0 ? (
                  <Button
                    variant="ghost"
                    className="px-2.5 text-danger-ink"
                    onClick={() => setProducts((list) => (list ?? []).filter((x) => x.sheetId !== p.sheetId))}
                  >
                    <X size={15} /> Remove
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {!products ? (
        error ? null : <Spinner label="Loading quotation…" />
      ) : (
        <div className="overflow-x-auto print:overflow-visible">
          <article className="quotation mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white text-[#1f2937] shadow-sm">
            <header className="flex items-center justify-between bg-[#1F3A5F] px-[20mm] py-[9mm]">
              <Image src="/manza-logo-white.png" alt="Manza Textile Mills" width={180} height={54} unoptimized className="h-[54px] w-auto" />
              <div className="text-right text-white">
                <p className="text-[1.9rem] font-bold leading-none tracking-wide">QUOTATION</p>
                <p className="mt-2 text-[0.8rem]">Date: {longDate(today)}</p>
              </div>
            </header>

            <div className="flex-1 px-[20mm] py-[10mm]">
              <div className="mb-8 flex items-start justify-between gap-8">
                <div className="flex-1">
                  <p className="mb-1.5 text-[0.9rem] font-bold text-[#1F3A5F]">Prepared for</p>
                  <input
                    className="w-full max-w-[90mm] rounded border border-[#cbd5e1] px-2 py-1.5 text-[0.95rem] print:hidden"
                    placeholder="Customer name"
                    value={customer}
                    onChange={(e) => setCustomer(e.target.value)}
                  />
                  <p className="hidden py-1.5 text-[0.95rem] print:block">{customer}</p>
                </div>
                <div className="text-right">
                  <p className="mb-1.5 text-[0.9rem] font-bold text-[#1F3A5F]">Valid until</p>
                  <p className="py-1.5 text-[0.95rem]">{longDate(validUntil)}</p>
                </div>
              </div>

              <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.88rem]">
                <thead>
                  <tr className="bg-[#1F3A5F] text-left font-bold text-white">
                    <th className="px-3 py-2.5">No.</th>
                    <th className="px-3 py-2.5">Item</th>
                    <th className="px-3 py-2.5">Size</th>
                    <th className="px-3 py-2.5">Fabric</th>
                    <th className="px-3 py-2.5 text-right">{term} price (USD / pc)</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map(({ p, r, key }, i) => {
                    const typed = priceText[key];
                    const calc = usdDigits(calcPrice(p, r));
                    // Print shows the typed value; a typed number is formatted like the calculated one.
                    const shown = typed ?? calc;
                    const printed = shown.trim() !== "" && Number.isFinite(Number(shown)) ? usdText(Number(shown)) : `USD ${shown}`;
                    return (
                      <tr key={key} className={i % 2 === 1 ? "bg-[#EEF2F8]" : "bg-white"}>
                        <td className="px-3 py-2.5">{i + 1}</td>
                        <td className="px-3 py-2.5">{p.item}</td>
                        <td className="px-3 py-2.5">{r.size}</td>
                        <td className="px-3 py-1.5">
                          <input
                            className="w-full rounded border border-[#cbd5e1] bg-transparent px-2 py-1 print:hidden"
                            value={fabricText[key] ?? ""}
                            onChange={(e) => setFabricText((f) => ({ ...f, [key]: e.target.value }))}
                            aria-label={`Fabric for ${p.item} ${r.size}`}
                          />
                          <span className="hidden py-1 print:inline">{fabricText[key] ?? ""}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right font-bold text-[#1F3A5F]">
                          <span className="inline-flex items-center gap-1 print:hidden">
                            USD
                            <input
                              inputMode="decimal"
                              className="w-[6.5rem] rounded border border-[#cbd5e1] bg-transparent px-2 py-1 text-right font-bold"
                              value={typed ?? calc}
                              onChange={(e) => setPriceText((t) => ({ ...t, [key]: e.target.value }))}
                              aria-label={`Price for ${p.item} ${r.size}`}
                            />
                          </span>
                          <span className="hidden print:inline">{printed}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-[#6b7280]">
                        This cost sheet has no active sizes.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>

              <div className="mt-10">
                <p className="mb-2 text-[0.9rem] font-bold text-[#1F3A5F]">Terms</p>
                <ol className="list-decimal space-y-1 pl-5 text-[0.78rem] text-[#6b7280]">
                  <li>
                    All prices are {term} {place}, in USD, per piece.
                  </li>
                  <li>Valid for 15 days from the date above.</li>
                  <li>Prices are based on the current fabric rate and may change before order confirmation.</li>
                  <li>Order quantity, payment terms and delivery time are agreed at order confirmation.</li>
                </ol>
              </div>
            </div>

            <footer className="bg-[#1F3A5F] px-[10mm] py-[5mm] text-center text-[0.7rem] text-white">
              Manza Textile Mills | 67-Sadhar, 15 KM Jhang Road, Faisalabad | Manzadocs@gmail.com | +92-41-2518216
            </footer>
          </article>
        </div>
      )}
    </>
  );
}
