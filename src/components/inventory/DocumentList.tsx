"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { dateLabel, num, periodFor, type Period } from "@/lib/ledgers";
import {
  DOC_KINDS,
  docModule,
  loadGateSuppliers,
  qtyText,
  roundQty,
  type DocKind,
  type GateSupplier,
  type InventoryStatus,
} from "@/lib/inventory";
import { Pager, ShipmentBadge, StatusPill, TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PeriodFilter } from "@/components/ledgers/LedgerUI";
import { ButtonLink, Card, EmptyState, ErrorNote, PageHeader, Spinner } from "@/components/ui";

const PAGE_SIZE = 100;

interface DocumentRow {
  id: string;
  doc_no: string;
  doc_date: string;
  supplier_name: string | null;
  destination: string | null;
  vehicle_no: string | null;
  status: InventoryStatus;
  created_by_email: string | null;
  shipment_id: string | null;
  inventory_entries: { quantity: number; reference_no: string | null; status: InventoryStatus; inventory_items: { unit: string } }[];
}

interface Filters {
  period: Period;
  status: InventoryStatus | "all";
  supplierId: string;
  search: string;
  page: number;
}

/** Posted lines only. Quantities in different units are not added together. */
function lineTotals(d: DocumentRow): { count: string; quantity: string } {
  const lines = d.inventory_entries.filter((l) => l.status === "posted");
  if (lines.length === 0) return { count: "-", quantity: "-" };
  const byUnit = new Map<string, number>();
  for (const l of lines) byUnit.set(l.inventory_items.unit, (byUnit.get(l.inventory_items.unit) ?? 0) + num(l.quantity));
  return { count: String(lines.length), quantity: [...byUnit].map(([unit, n]) => `${qtyText(roundQty(n))} ${unit}`).join(", ") };
}

/** The lines of a shipment's document carry the shipment number as their reference. */
const shipmentNo = (d: DocumentRow) => d.inventory_entries[0]?.reference_no ?? null;

/** "contains" for an or() filter: the text is quoted, and its own wildcards are escaped. */
function contains(text: string): string {
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
  return `ilike."${like.replace(/[\\"]/g, "\\$&")}"`;
}

/** The Gate In, Gate Out and Utilization lists. */
export function DocumentList({ kind }: { kind: DocKind }) {
  const { can } = useAuth();
  const info = DOC_KINDS[kind];
  const [filters, setFilters] = useState<Filters>(() => ({ period: periodFor("all"), status: "all", supplierId: "all", search: "", page: 0 }));
  const [searchText, setSearchText] = useState("");
  const [suppliers, setSuppliers] = useState<GateSupplier[]>([]);
  const [result, setResult] = useState<{ rows: DocumentRow[]; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Any filter change goes back to the first page. */
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, page: 0, ...patch }));

  useEffect(() => {
    void (async () => {
      try {
        setSuppliers(await loadGateSuppliers());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the suppliers.");
      }
    })();
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const search = searchText.trim();
      setFilters((f) => (f.search === search ? f : { ...f, search, page: 0 }));
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchText]);

  useEffect(() => {
    let current = true;
    void (async () => {
      let q = supabase
        .from("inventory_documents")
        .select(
          "id, doc_no, doc_date, supplier_name, destination, vehicle_no, status, created_by_email, shipment_id, inventory_entries(quantity, reference_no, status, inventory_items(unit))",
          { count: "exact" },
        )
        .eq("doc_type", info.type)
        .eq("direction", info.direction);
      if (filters.period.from) q = q.gte("doc_date", filters.period.from);
      if (filters.period.to) q = q.lte("doc_date", filters.period.to);
      if (filters.status !== "all") q = q.eq("status", filters.status);
      if (filters.supplierId !== "all") q = q.eq("supplier_id", filters.supplierId);
      if (filters.search) {
        const match = contains(filters.search);
        q = q.or(`doc_no.${match},vehicle_no.${match},reference.${match}`);
      }
      const from = filters.page * PAGE_SIZE;
      const { data, count, error: err } = await q
        .order("doc_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (!current) return;
      if (err) {
        setError(err.message);
        return;
      }
      setError(null);
      setResult({ rows: (data ?? []) as unknown as DocumentRow[], count: count ?? 0 });
    })();
    return () => {
      current = false;
    };
  }, [filters, info]);

  const filtered = filters.period.preset !== "all" || filters.status !== "all" || filters.supplierId !== "all" || !!filters.search;
  const partyOf = (d: DocumentRow) => [d.supplier_name, d.destination].filter(Boolean).join(", ") || "-";

  return (
    <div>
      <PageHeader title={info.label} description={kind === "utilization" ? "Material used, newest first." : "Gate passes, newest first."}>
        {can(docModule(info.type), "add") ? (
          <ButtonLink href={`/inventory/documents/new?type=${kind}`} variant="primary">
            New {info.label}
          </ButtonLink>
        ) : null}
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}

      <Card className="mb-5 p-5">
        <div className="flex flex-col gap-4">
          <PeriodFilter period={filters.period} onChange={(period) => set({ period })} allowAll />
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="field max-w-[9rem]"
              value={filters.status}
              onChange={(e) => set({ status: e.target.value as Filters["status"] })}
              aria-label="Status"
            >
              <option value="all">All</option>
              <option value="posted">Posted</option>
              <option value="void">Void</option>
            </select>
            {suppliers.length > 0 ? (
              <select className="field max-w-[16rem]" value={filters.supplierId} onChange={(e) => set({ supplierId: e.target.value })} aria-label="Supplier">
                <option value="all">All suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              className="field max-w-[20rem]"
              placeholder="Search number, vehicle or reference"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              aria-label="Search number, vehicle or reference"
            />
          </div>
        </div>
      </Card>

      {!result ? (
        error ? null : <Spinner label="Loading documents…" />
      ) : result.count === 0 ? (
        <EmptyState
          title={filtered ? "No documents match these filters" : info.empty}
          description={filtered ? undefined : `Each new ${info.label} document will be listed here.`}
        />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {result.rows.map((d) => {
              const t = lineTotals(d);
              return (
                <Card key={d.id} className="p-4 text-[0.88rem]">
                  <Link href={`/inventory/documents/${d.id}`} className="block">
                    <span className="mb-1 flex items-center justify-between gap-3">
                      <span className="text-[1rem] font-semibold text-ink">{d.doc_no}</span>
                      <StatusPill status={d.status} />
                    </span>
                    <span className="block text-ink">{partyOf(d)}</span>
                    <span className="block text-ink-soft">
                      {dateLabel(d.doc_date)}
                      {d.vehicle_no ? `, vehicle ${d.vehicle_no}` : ""}
                    </span>
                    <span className="block text-ink-soft">
                      Items: {t.count}, quantity: {t.quantity}
                    </span>
                    <span className="block break-all text-[0.8rem] text-ink-soft">By {d.created_by_email || "-"}</span>
                  </Link>
                  <ShipmentBadge id={d.shipment_id} no={shipmentNo(d)} direction={info.direction} />
                </Card>
              );
            })}
          </div>
          <Card className="hidden overflow-hidden md:block">
            <div className={TABLE_SCROLL}>
              <table className="w-full text-left text-[0.9rem]">
                <thead>
                  <tr className="text-[0.78rem] text-ink-soft">
                    <th className="px-4 py-3 font-medium">Document no</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Supplier</th>
                    <th className="px-4 py-3 font-medium">Vehicle</th>
                    <th className="px-4 py-3 text-right font-medium">Items</th>
                    <th className="px-4 py-3 text-right font-medium">Total quantity</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">By</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((d) => {
                    const t = lineTotals(d);
                    return (
                      <tr key={d.id} className="border-b border-hairline last:border-0">
                        <td className="whitespace-nowrap px-4 py-3">
                          <Link href={`/inventory/documents/${d.id}`} className="font-medium text-ink hover:underline">
                            {d.doc_no}
                          </Link>
                          <span className="block">
                            <ShipmentBadge id={d.shipment_id} no={shipmentNo(d)} direction={info.direction} />
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-ink-soft">{dateLabel(d.doc_date)}</td>
                        <td className="px-4 py-3 text-ink">{partyOf(d)}</td>
                        <td className="px-4 py-3 text-ink-soft">{d.vehicle_no || "-"}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink-soft">{t.count}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink">{t.quantity}</td>
                        <td className="px-4 py-3">
                          <StatusPill status={d.status} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-[0.82rem] text-ink-soft">{d.created_by_email || "-"}</td>
                      </tr>
                    );
                  })}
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
