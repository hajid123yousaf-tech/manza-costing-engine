"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AddOrEdit, EditOnly } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import {
  byCurrency,
  clearParties,
  errorText,
  loadParties,
  loadShipments,
  partyTypeLabel,
  type ShipmentRow,
  type TradeParty,
} from "@/lib/trade";
import { TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PartyDialog, money } from "@/components/trade/TradeUI";
import { Button, Card, EmptyState, ErrorNote, PageHeader, Pill, Spinner, SuccessNote, cn } from "@/components/ui";
import { usePagedRows } from "@/components/usePagedRows";

export default function PartiesPage() {
  const [parties, setParties] = useState<TradeParty[] | null>(null);
  const [shipments, setShipments] = useState<ShipmentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<TradeParty | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, rows] = await Promise.all([loadParties(), loadShipments()]);
      setParties(list);
      setShipments(rows);
    } catch (e) {
      setError(errorText(e, "Could not load the parties"));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  /** Posted shipments of each party. */
  const usage = useMemo(() => {
    const rows = new Map<string, ShipmentRow[]>();
    for (const s of shipments) {
      if (s.status !== "posted" || !s.party_id) continue;
      rows.set(s.party_id, [...(rows.get(s.party_id) ?? []), s]);
    }
    return new Map([...rows].map(([id, list]) => [id, { count: list.length, invoiced: byCurrency(list, (s) => s.invoice_amount) }]));
  }, [shipments]);

  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    return (parties ?? []).filter(
      (p) => !text || [p.name, p.country, p.city, p.contact_person, p.phone, p.email, p.tax_id].some((x) => x?.toLowerCase().includes(text)),
    );
  }, [parties, search]);
  const paged = usePagedRows(filtered, search);

  async function toggleActive(p: TradeParty) {
    setBusyId(p.id);
    setError(null);
    setNotice(null);
    try {
      const saved = await rowsOf(supabase.from("trade_parties").update({ is_active: !p.is_active }).eq("id", p.id).select("id"));
      if (saved.length === 0) throw new Error("The party could not be changed");
      clearParties();
      await load();
      setNotice(`${p.name} is now ${p.is_active ? "inactive" : "active"}.`);
    } catch (e) {
      setError(errorText(e, "The party could not be changed"));
    }
    setBusyId(null);
  }

  return (
    <div>
      <PageHeader title="Parties" description="Customers and suppliers for imports and exports.">
        <AddOrEdit>
          <Button variant="primary" onClick={() => setDialog("new")}>
            Add party
          </Button>
        </AddOrEdit>
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      <input
        className="field mb-5 max-w-[22rem]"
        placeholder="Search name, country, contact or tax ID"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search parties"
      />

      {!parties ? (
        error ? null : <Spinner label="Loading parties…" />
      ) : filtered.length === 0 ? (
        <EmptyState title={parties.length > 0 ? "No parties match this search" : "No parties yet"} />
      ) : (
        <>
          <Card className="overflow-hidden">
            <div className={TABLE_SCROLL}>
              <table className="w-full text-left text-[0.88rem]">
                <thead>
                  <tr className="text-[0.78rem] text-ink-soft">
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Country and city</th>
                    <th className="px-4 py-3 font-medium">Contact</th>
                    <th className="px-4 py-3 font-medium">Currency and terms</th>
                    <th className="px-4 py-3 text-right font-medium">Shipments</th>
                    <th className="px-4 py-3 text-right font-medium">Total invoiced</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((p) => {
                    const use = usage.get(p.id);
                    return (
                      <tr key={p.id} className={cn("border-b border-hairline align-top last:border-0", !p.is_active && "bg-canvas")}>
                        <td className="min-w-[10rem] px-4 py-3">
                          <span className="font-medium text-ink">{p.name}</span>
                          {!p.is_active ? (
                            <span className="ml-2">
                              <Pill>Inactive</Pill>
                            </span>
                          ) : null}
                          {p.tax_id ? <span className="block text-[0.78rem] text-ink-soft">Tax ID: {p.tax_id}</span> : null}
                        </td>
                        <td className="px-4 py-3 text-ink-soft">{partyTypeLabel(p.party_type)}</td>
                        <td className="px-4 py-3 text-ink-soft">{[p.city, p.country].filter(Boolean).join(", ") || "-"}</td>
                        <td className="px-4 py-3 text-ink-soft">
                          {[p.contact_person, p.phone, p.email].filter(Boolean).map((x) => (
                            <span key={x} className="block">
                              {x}
                            </span>
                          ))}
                          {!p.contact_person && !p.phone && !p.email ? "-" : null}
                        </td>
                        <td className="px-4 py-3 text-ink-soft">
                          {p.default_currency}
                          {p.default_terms ? <span className="block text-[0.8rem]">{p.default_terms}</span> : null}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-ink">{use?.count ?? 0}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-ink">
                          {use?.invoiced.map((x) => (
                            <span key={x.currency} className="block">
                              {money(x.currency, x.amount)}
                            </span>
                          )) ?? "-"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right">
                          <EditOnly>
                            <Button variant="ghost" className="px-3 py-1 text-[0.84rem]" onClick={() => setDialog(p)}>
                              Edit
                            </Button>
                            <Button variant="ghost" className="px-3 py-1 text-[0.84rem]" disabled={busyId === p.id} onClick={() => void toggleActive(p)}>
                              {p.is_active ? "Deactivate" : "Activate"}
                            </Button>
                          </EditOnly>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          {paged.pager}
        </>
      )}

      {dialog ? (
        <PartyDialog
          party={dialog === "new" ? undefined : dialog}
          onClose={() => setDialog(null)}
          onSaved={(p) => {
            setNotice(dialog === "new" ? `${p.name} added.` : `${p.name} saved.`);
            setDialog(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}
