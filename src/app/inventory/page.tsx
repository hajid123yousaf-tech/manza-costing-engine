"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AddOrEdit, EditOnly, useAuth } from "@/lib/auth";
import { fmtAmt, round2 } from "@/lib/ledgers";
import { CATEGORIES, SUB_TYPES, categoryLabel, isLow, loadStockItems, qtyText, subTypeLabel, type Category, type StockItem } from "@/lib/inventory";
import { ItemForm, Tabs } from "@/components/inventory/InventoryUI";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, Spinner, SuccessNote, cn } from "@/components/ui";
import { usePagedRows } from "@/components/usePagedRows";

const TABS: { value: Category | "all"; label: string }[] = [{ value: "all", label: "All" }, ...CATEGORIES];

export default function InventoryPage() {
  const { can } = useAuth();
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<Category | "all">("all");
  /** A type within the chosen category. */
  const [subType, setSubType] = useState("all");
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems(await loadStockItems(showInactive));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the inventory.");
    }
  }, [showInactive]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  const types = tab === "all" ? [] : SUB_TYPES[tab];

  /** Active items only. A chosen type narrows the total of its category. */
  const totals = useMemo(
    () =>
      CATEGORIES.map((c) => {
        const byType = c.value === tab && subType !== "all";
        const list = (items ?? []).filter((i) => i.is_active && i.category === c.value && (!byType || i.sub_type === subType));
        const type = byType ? SUB_TYPES[c.value].find((t) => t.value === subType)?.label : undefined;
        return { ...c, type, count: list.length, value: round2(list.reduce((s, i) => s + i.value, 0)) };
      }),
    [items, tab, subType],
  );

  const q = search.trim().toLowerCase();
  const shown = useMemo(
    () => (items ?? []).filter((i) => (tab === "all" || i.category === tab) && (subType === "all" || i.sub_type === subType) && (!q || i.name.toLowerCase().includes(q))),
    [items, tab, subType, q],
  );
  const paged = usePagedRows(shown, `${tab}|${subType}|${q}|${showInactive}`);

  return (
    <div>
      <PageHeader title="Inventory" description="Stock on hand and its value, item by item. Amounts in PKR.">
        <div className="flex flex-wrap items-center gap-2">
          <AddOrEdit>
            <ButtonLink href="/inventory/entries/new?direction=in">Stock In</ButtonLink>
            <ButtonLink href="/inventory/entries/new?direction=out">Stock Out</ButtonLink>
          </AddOrEdit>
          {can("inventory_gatepass", "add") ? <ButtonLink href="/inventory/documents/new?type=gatepass">Gatepass</ButtonLink> : null}
          {can("inventory_utilization", "add") ? <ButtonLink href="/inventory/documents/new?type=utilization">Utilization</ButtonLink> : null}
          <EditOnly>
            <Button
              variant="primary"
              onClick={() => {
                setNotice(null);
                setAdding(true);
              }}
            >
              Add item
            </Button>
          </EditOnly>
        </div>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      {adding ? (
        <ItemForm
          onCancel={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            setNotice("Item added.");
            void load();
          }}
        />
      ) : null}

      {!items ? (
        error ? null : <Spinner label="Loading inventory…" />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-5 lg:grid-cols-4">
            {totals.map((t) => (
              <Card key={t.label} className="p-5">
                <p className="text-[0.8rem] font-medium text-ink-soft">{t.label}</p>
                <p className="mt-1 text-[1.2rem] font-bold tabular-nums text-ink">{fmtAmt(t.value)}</p>
                <p className="text-[0.8rem] text-ink-soft">
                  {t.count} item{t.count === 1 ? "" : "s"}
                  {t.type ? ` · ${t.type}` : ""}
                </p>
              </Card>
            ))}
          </div>

          <div className="mb-5 flex flex-wrap items-center gap-3">
            <Tabs
              tabs={TABS}
              value={tab}
              onChange={(t) => {
                setTab(t);
                setSubType("all");
              }}
            />
            <input
              className="field max-w-[16rem]"
              placeholder="Search items"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search items"
            />
            <label className="flex items-center gap-2 text-[0.85rem] text-ink-soft">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show inactive
            </label>
            {types.length > 0 ? (
              <div className="flex w-full flex-wrap gap-1.5">
                {[{ value: "all", label: "All" }, ...types].map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    aria-pressed={subType === t.value}
                    onClick={() => setSubType(t.value)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[0.78rem] font-medium transition-colors",
                      subType === t.value ? "border-ink bg-ink text-white" : "border-hairline bg-surface text-ink-soft hover:text-ink",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[0.9rem]">
                <thead>
                  <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Unit</th>
                    <th className="px-4 py-3 text-right font-medium">Stock on hand</th>
                    <th className="px-4 py-3 text-right font-medium">Last rate</th>
                    <th className="px-4 py-3 text-right font-medium">Average rate</th>
                    <th className="px-4 py-3 text-right font-medium">Stock value</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((i) => {
                    const low = i.is_active && isLow(i);
                    return (
                      <tr key={i.id} className={cn("border-b border-hairline last:border-0", low && "bg-[#fdf2f2]", !i.is_active && "opacity-55")}>
                        <td className="px-4 py-2.5">
                          <Link href={`/inventory/items/${i.id}`} className="font-medium text-ink hover:underline">
                            {i.name}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-ink-soft">{categoryLabel(i.category)}</td>
                        <td className="px-4 py-2.5 text-ink-soft">{subTypeLabel(i) ?? "-"}</td>
                        <td className="px-4 py-2.5 text-ink-soft">{i.unit}</td>
                        <td className={cn("whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums", low ? "text-danger-ink" : "text-ink")}>
                          {qtyText(i.onHand)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink-soft">
                          {i.lastRate === null ? "—" : fmtAmt(i.lastRate)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink-soft">{fmtAmt(i.averageRate)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-ink">{fmtAmt(i.value)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          {!i.is_active ? (
                            <Pill>Inactive</Pill>
                          ) : low ? (
                            <span className="rounded-full border border-danger-line px-2.5 py-0.5 text-[0.78rem] font-medium text-danger-ink">
                              Low stock
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                        {items.length === 0 ? "No items yet." : "No items match."}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
          {paged.pager}
        </>
      )}
    </div>
  );
}
