"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AddOrEdit } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { dateLabel, fmtAmt, num, periodFor, voidedText, type Period } from "@/lib/ledgers";
import { CATEGORIES, amountOf, loadItems, qtyText, reasonLabel, type Category, type Direction, type InventoryItem } from "@/lib/inventory";
import { ENTRY_COLUMNS, EntryActions, type EntryRow } from "@/components/inventory/EntryActions";
import { DocumentRef, EditedNote, Pager, ShipmentBadge, TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PeriodFilter } from "@/components/ledgers/LedgerUI";
import { ButtonLink, Card, ErrorNote, PageHeader, Pill, Spinner, SuccessNote, cn } from "@/components/ui";

const PAGE_SIZE = 100;

type ListRow = EntryRow & { inventory_items: { name: string; unit: string } };

interface Filters {
  period: Period;
  category: Category | "all";
  itemId: string;
  direction: Direction | "all";
  includeVoid: boolean;
  page: number;
}

export default function InventoryEntriesPage() {
  const [filters, setFilters] = useState<Filters>(() => ({
    period: periodFor("all"),
    category: "all",
    itemId: "all",
    direction: "all",
    includeVoid: false,
    page: 0,
  }));
  const [items, setItems] = useState<Pick<InventoryItem, "id" | "name" | "category">[]>([]);
  const [result, setResult] = useState<{ rows: ListRow[]; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Changes after an entry is changed, to load the page again. */
  const [reloads, setReloads] = useState(0);

  /** Any filter change goes back to the first page. */
  const set = (patch: Partial<Filters>) => {
    setNotice(null);
    setFilters((f) => ({ ...f, page: 0, ...patch }));
  };

  useEffect(() => {
    void (async () => {
      try {
        setItems(await loadItems());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the items.");
      }
    })();
  }, []);

  useEffect(() => {
    let current = true;
    void (async () => {
      let q = supabase
        .from("inventory_entries")
        .select(`${ENTRY_COLUMNS}, inventory_items!inner(name, unit)`, { count: "exact" });
      if (filters.period.from) q = q.gte("entry_date", filters.period.from);
      if (filters.period.to) q = q.lte("entry_date", filters.period.to);
      if (filters.category !== "all") q = q.eq("inventory_items.category", filters.category);
      if (filters.itemId !== "all") q = q.eq("item_id", filters.itemId);
      if (filters.direction !== "all") q = q.eq("direction", filters.direction);
      if (!filters.includeVoid) q = q.eq("status", "posted");
      const from = filters.page * PAGE_SIZE;
      const { data, count, error: err } = await q
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (!current) return;
      if (err) {
        setError(err.message);
        return;
      }
      setError(null);
      setResult({ rows: (data ?? []) as unknown as ListRow[], count: count ?? 0 });
    })();
    return () => {
      current = false;
    };
  }, [filters, reloads]);

  const itemOptions = items.filter((i) => filters.category === "all" || i.category === filters.category);

  return (
    <div>
      <PageHeader title="Stock entries" description="Every stock in and stock out, newest first.">
        <AddOrEdit>
          <ButtonLink href="/inventory/entries/new?direction=in" variant="primary">
            Stock In
          </ButtonLink>
          <ButtonLink href="/inventory/entries/new?direction=out" variant="primary">
            Stock Out
          </ButtonLink>
        </AddOrEdit>
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      <Card className="mb-5 p-5">
        <div className="flex flex-col gap-4">
          <PeriodFilter period={filters.period} onChange={(period) => set({ period })} allowAll />
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="field max-w-[15rem]"
              value={filters.category}
              onChange={(e) => set({ category: e.target.value as Category | "all", itemId: "all" })}
              aria-label="Category"
            >
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <select className="field max-w-[16rem]" value={filters.itemId} onChange={(e) => set({ itemId: e.target.value })} aria-label="Item">
              <option value="all">All items</option>
              {itemOptions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
            <select
              className="field max-w-[9rem]"
              value={filters.direction}
              onChange={(e) => set({ direction: e.target.value as Direction | "all" })}
              aria-label="In or out"
            >
              <option value="all">In and out</option>
              <option value="in">In</option>
              <option value="out">Out</option>
            </select>
            <label className="flex items-center gap-2 text-[0.88rem] text-ink-soft">
              <input type="checkbox" checked={filters.includeVoid} onChange={(e) => set({ includeVoid: e.target.checked })} />
              Include void
            </label>
          </div>
        </div>
      </Card>

      {!result ? (
        error ? null : <Spinner label="Loading entries…" />
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className={TABLE_SCROLL}>
              <table className="w-full text-left text-[0.88rem]">
                <thead>
                  <tr className="text-[0.78rem] text-ink-soft">
                    <th className="px-3 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Item</th>
                    <th className="px-3 py-3 font-medium">In / Out</th>
                    <th className="px-3 py-3 font-medium">Reason</th>
                    <th className="px-3 py-3 font-medium">Party</th>
                    <th className="px-3 py-3 font-medium">Reference</th>
                    <th className="px-3 py-3 font-medium">Document</th>
                    <th className="px-3 py-3 text-right font-medium">Quantity</th>
                    <th className="px-3 py-3 text-right font-medium">Rate</th>
                    <th className="px-3 py-3 text-right font-medium">Amount</th>
                    <th className="px-3 py-3 font-medium">By</th>
                    <th className="px-3 py-3" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => {
                    const isVoid = r.status === "void";
                    const cell = cn("px-3 py-2 text-ink-soft", isVoid && "line-through opacity-60");
                    const number = cn(cell, "whitespace-nowrap text-right tabular-nums");
                    return (
                      <tr key={r.id} className="border-b border-hairline align-top last:border-0">
                        <td className={cn(cell, "whitespace-nowrap")}>{dateLabel(r.entry_date)}</td>
                        <td className="px-3 py-2">
                          <Link href={`/inventory/items/${r.item_id}`} className={cn("font-medium text-ink hover:underline", isVoid && "line-through opacity-60")}>
                            {r.inventory_items.name}
                          </Link>
                          {isVoid ? <span className="block text-[0.78rem] text-danger-ink">{voidedText(r)}</span> : null}
                          <EditedNote record={r} />
                        </td>
                        <td className="px-3 py-2">
                          <Pill tone={r.direction === "in" ? "mint" : "neutral"}>{r.direction === "in" ? "In" : "Out"}</Pill>
                        </td>
                        <td className="px-3 py-2 text-ink-soft">
                          <span className={cn("block", isVoid && "line-through opacity-60")}>{reasonLabel(r.reason)}</span>
                          <ShipmentBadge id={r.shipment_id} no={r.reference_no} direction={r.direction} />
                        </td>
                        <td className={cell}>{r.party || "-"}</td>
                        <td className={cell}>{r.reference_no || "-"}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <DocumentRef id={r.document_id} doc={r.inventory_documents} />
                        </td>
                        <td className={number}>
                          {qtyText(num(r.quantity))} {r.inventory_items.unit}
                        </td>
                        <td className={number}>{r.rate === null ? "-" : fmtAmt(num(r.rate))}</td>
                        <td className={number}>{r.rate === null ? "-" : fmtAmt(amountOf(r.quantity, r.rate))}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-[0.8rem] text-ink-soft">{r.created_by_email || "-"}</td>
                        <td className="whitespace-nowrap px-2 py-1">
                          <EntryActions
                            entry={r}
                            itemName={r.inventory_items.name}
                            onDone={(message) => {
                              setNotice(message);
                              setReloads((n) => n + 1);
                            }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                  {result.rows.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                        No entries match these filters.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
          <Pager page={filters.page} pageSize={PAGE_SIZE} count={result.count} onChange={(page) => set({ page })} />
        </>
      )}
    </div>
  );
}
