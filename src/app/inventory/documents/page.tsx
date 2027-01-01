"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { dateLabel, periodFor, type Period } from "@/lib/ledgers";
import { docModule, type DocType, type InventoryStatus } from "@/lib/inventory";
import { Pager, Tabs } from "@/components/inventory/InventoryUI";
import { PeriodFilter } from "@/components/ledgers/LedgerUI";
import { ButtonLink, Card, ErrorNote, PageHeader, Pill, Spinner } from "@/components/ui";

const PAGE_SIZE = 100;
const TABS: { value: DocType; label: string }[] = [
  { value: "gatepass", label: "Gatepass" },
  { value: "utilization", label: "Utilization" },
];

interface DocumentRow {
  id: string;
  doc_no: string;
  doc_date: string;
  reference: string | null;
  destination: string | null;
  status: InventoryStatus;
  created_by_email: string | null;
}

export default function InventoryDocumentsPage() {
  const { can } = useAuth();
  const tabs = TABS.filter((t) => can(docModule(t.value), "view"));
  const [filters, setFilters] = useState<{ type: DocType; period: Period; page: number }>(() => ({
    type: tabs[0]?.value ?? "gatepass",
    period: periodFor("all"),
    page: 0,
  }));
  const [result, setResult] = useState<{ rows: DocumentRow[]; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      let q = supabase
        .from("inventory_documents")
        .select("id, doc_no, doc_date, reference, destination, status, created_by_email", { count: "exact" })
        .eq("doc_type", filters.type);
      if (filters.period.from) q = q.gte("doc_date", filters.period.from);
      if (filters.period.to) q = q.lte("doc_date", filters.period.to);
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
      setResult({ rows: (data ?? []) as DocumentRow[], count: count ?? 0 });
    })();
    return () => {
      current = false;
    };
  }, [filters]);

  return (
    <div>
      <PageHeader title="Inventory documents" description="Gatepasses and material utilizations, newest first.">
        {can("inventory_gatepass", "add") ? (
          <ButtonLink href="/inventory/documents/new?type=gatepass" variant="primary">
            New gatepass
          </ButtonLink>
        ) : null}
        {can("inventory_utilization", "add") ? (
          <ButtonLink href="/inventory/documents/new?type=utilization" variant="primary">
            New utilization
          </ButtonLink>
        ) : null}
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Tabs tabs={tabs} value={filters.type} onChange={(type) => setFilters((f) => ({ ...f, type, page: 0 }))} />
        <PeriodFilter period={filters.period} onChange={(period) => setFilters((f) => ({ ...f, period, page: 0 }))} allowAll />
      </div>

      {!result ? (
        error ? null : <Spinner label="Loading documents…" />
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[0.92rem]">
                <thead>
                  <tr className="border-b border-hairline text-[0.8rem] font-medium text-ink-soft">
                    <th className="px-5 py-3 font-medium">Number</th>
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">Reference</th>
                    <th className="px-5 py-3 font-medium">Destination</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">By</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((d) => (
                    <tr key={d.id} className="border-b border-hairline last:border-0">
                      <td className="whitespace-nowrap px-5 py-3">
                        <Link href={`/inventory/documents/${d.id}`} className="font-medium text-ink hover:underline">
                          {d.doc_no}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-ink-soft">{dateLabel(d.doc_date)}</td>
                      <td className="px-5 py-3 text-ink-soft">{d.reference || "—"}</td>
                      <td className="px-5 py-3 text-ink-soft">{d.destination || "—"}</td>
                      <td className="px-5 py-3">
                        <Pill tone={d.status === "void" ? "neutral" : "mint"}>{d.status === "void" ? "Void" : "Posted"}</Pill>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-[0.82rem] text-ink-soft">{d.created_by_email || "-"}</td>
                    </tr>
                  ))}
                  {result.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                        No documents for these dates.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
          <Pager page={filters.page} pageSize={PAGE_SIZE} count={result.count} onChange={(page) => setFilters((f) => ({ ...f, page }))} />
        </>
      )}
    </div>
  );
}
