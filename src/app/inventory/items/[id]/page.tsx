"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { EditOnly } from "@/lib/auth";
import { dateLabel, fmtAmt, num, periodFor, periodLabel, voidedText, type Period, type ReportTable } from "@/lib/ledgers";
import { fetchAllPages } from "@/lib/ledgersData";
import {
  ITEM_COLUMNS,
  amountOf,
  categoryLabel,
  cleanItem,
  computeStock,
  isLow,
  qtyText,
  roundQty,
  subTypeLabel,
  type Direction,
  type DocType,
  type InventoryItem,
  type InventoryStatus,
} from "@/lib/inventory";
import { DocumentRef, ItemForm, VoidForm } from "@/components/inventory/InventoryUI";
import { PeriodFilter, PrintReport } from "@/components/ledgers/LedgerUI";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner, SuccessNote, cn } from "@/components/ui";

type Item = InventoryItem & { notes: string | null };

/** Every posted entry, for the stock figures and the balance before the chosen dates. */
interface PostedEntry {
  entry_date: string;
  direction: Direction;
  quantity: number;
  rate: number | null;
}

interface LedgerRow extends PostedEntry {
  id: string;
  reason: string | null;
  party: string | null;
  reference_no: string | null;
  note: string | null;
  status: InventoryStatus;
  void_reason: string | null;
  created_by_email: string | null;
  voided_by_email: string | null;
  document_id: string | null;
  inventory_documents: { doc_no: string; doc_type: DocType } | null;
}

interface Loaded {
  item: Item;
  posted: PostedEntry[];
  rows: LedgerRow[];
  period: Period;
}

const ORDER = ["entry_date", "created_at", "id"];

export default function InventoryItemPage() {
  const { id } = useParams<{ id: string }>();
  const [period, setPeriod] = useState<Period>(() => periodFor("all"));
  const [data, setData] = useState<Loaded | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [voidingId, setVoidingId] = useState<string | null>(null);

  const fetchData = useCallback(async (): Promise<Loaded | null> => {
    const [itemRes, posted, rows] = await Promise.all([
      supabase.from("inventory_items").select(`${ITEM_COLUMNS}, notes`).eq("id", id).maybeSingle(),
      fetchAllPages<PostedEntry>("inventory_entries", "entry_date, direction, quantity, rate", ORDER, (q) =>
        q.eq("item_id", id).eq("status", "posted"),
      ),
      fetchAllPages<LedgerRow>(
        "inventory_entries",
        "id, entry_date, direction, reason, quantity, rate, party, reference_no, note, status, void_reason, created_by_email, voided_by_email, document_id, inventory_documents(doc_no, doc_type)",
        ORDER,
        (q) => {
          let f = q.eq("item_id", id);
          if (period.from) f = f.gte("entry_date", period.from);
          if (period.to) f = f.lte("entry_date", period.to);
          return f;
        },
      ),
    ]);
    if (itemRes.error) throw new Error(itemRes.error.message);
    if (!itemRes.data) return null;
    return { item: cleanItem(itemRes.data as unknown as Item), posted, rows, period };
  }, [id, period]);

  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const d = await fetchData();
        if (!current) return;
        setData(d);
        setNotFound(!d);
        setError(null);
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : "Could not load the item.");
      }
    })();
    return () => {
      current = false;
    };
  }, [fetchData, reloads]);

  const view = useMemo(() => {
    if (!data) return null;
    const { item, posted, rows } = data;
    const signed = (e: PostedEntry) => (e.direction === "in" ? num(e.quantity) : -num(e.quantity));
    const from = data.period.from;
    const opening = roundQty(item.opening_qty + (from ? posted.filter((e) => e.entry_date < from).reduce((s, e) => s + signed(e), 0) : 0));
    const lines: (LedgerRow & { balance: number })[] = [];
    let balance = opening;
    for (const r of rows) {
      // Void entries stay listed but never change the balance.
      if (r.status === "posted") balance = roundQty(balance + signed(r));
      lines.push({ ...r, balance });
    }
    const sum = (d: Direction) =>
      roundQty(rows.filter((r) => r.status === "posted" && r.direction === d).reduce((s, r) => s + num(r.quantity), 0));
    return { stock: { ...item, ...computeStock(item, posted) }, opening, lines, totalIn: sum("in"), totalOut: sum("out"), closing: balance };
  }, [data]);

  async function voidEntry(entryId: string, reason: string) {
    setError(null);
    setNotice(null);
    const { error: err } = await supabase
      .from("inventory_entries")
      .update({ status: "void", void_reason: reason })
      .eq("id", entryId)
      .is("document_id", null)
      .select("id")
      .single();
    if (err) {
      setError(err.message);
      return;
    }
    setVoidingId(null);
    setNotice("Entry voided.");
    setReloads((n) => n + 1);
  }

  if (!data || !view) {
    return (
      <>
        {error ? <ErrorNote message={error} /> : null}
        {notFound ? (
          <Card className="p-6">
            <p className="mb-4 text-ink">Item not found.</p>
            <ButtonLink href="/inventory">Back to inventory</ButtonLink>
          </Card>
        ) : error ? null : (
          <Spinner label="Loading item…" />
        )}
      </>
    );
  }

  const { item } = data;
  const s = view.stock;
  const pLabel = periodLabel(data.period);
  const printTable: ReportTable = {
    headers: ["Date", "Reason", "Party", "Reference", "Document", "In", "Out", "Rate", "Amount", "Balance"],
    numeric: [false, false, false, false, false, true, true, true, true, true],
    rows: [
      { cells: [null, "Opening balance", null, null, null, null, null, null, null, qtyText(view.opening)], kind: "total" },
      ...view.lines.map((r) => ({
        kind: r.status === "void" ? ("void" as const) : undefined,
        cells: [
          dateLabel(r.entry_date),
          r.reason ?? "",
          r.party ?? "",
          r.reference_no ?? "",
          r.inventory_documents?.doc_no ?? "",
          r.direction === "in" ? qtyText(num(r.quantity)) : null,
          r.direction === "out" ? qtyText(num(r.quantity)) : null,
          r.rate === null ? null : num(r.rate),
          r.rate === null ? null : amountOf(r.quantity, r.rate),
          r.status === "void" ? null : qtyText(r.balance),
        ],
      })),
      { cells: [null, "Total", null, null, null, qtyText(view.totalIn), qtyText(view.totalOut), null, null, qtyText(view.closing)], kind: "total" },
    ],
  };

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={item.name} description={[categoryLabel(item.category), subTypeLabel(item), `Unit: ${item.unit}`, item.notes].filter(Boolean).join(" · ")}>
          {!item.is_active ? <Pill>Inactive</Pill> : null}
          <ButtonLink href="/inventory" variant="ghost">
            All items
          </ButtonLink>
          <EditOnly>
            <Button
              onClick={() => {
                setNotice(null);
                setEditing(true);
              }}
            >
              Edit item
            </Button>
          </EditOnly>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        {editing ? (
          <ItemForm
            item={item}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              setNotice("Item saved.");
              setReloads((n) => n + 1);
            }}
          />
        ) : null}

        <div className="mb-6 grid grid-cols-2 gap-5 lg:grid-cols-3">
          <Stat label={`Current stock (${item.unit})`} value={qtyText(s.onHand)} hint={isLow(s) ? `Low stock: minimum is ${qtyText(num(s.min_level))}` : undefined} />
          <Stat label="Stock value (PKR)" value={fmtAmt(s.value)} />
          <Stat label="Average rate" value={fmtAmt(s.averageRate)} />
          <Stat label="Last rate" value={s.lastRate === null ? "—" : fmtAmt(s.lastRate)} />
          <Stat label={`Opening quantity (${item.unit})`} value={qtyText(item.opening_qty)} />
          <Stat label="Opening rate" value={fmtAmt(item.opening_rate)} />
        </div>

        <Card className="mb-5 p-5">
          <PeriodFilter period={period} onChange={setPeriod} allowAll />
        </Card>

        <SectionHeading
          title="Item ledger"
          description={`${pLabel} · Quantities in ${item.unit}, amounts in PKR`}
          action={
            <Button onClick={() => window.print()}>
              <Printer size={16} /> Print
            </Button>
          }
        />
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[0.88rem]">
              <thead>
                <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                  <th className="px-3 py-3 font-medium">Date</th>
                  <th className="px-3 py-3 font-medium">Reason</th>
                  <th className="px-3 py-3 font-medium">Party</th>
                  <th className="px-3 py-3 font-medium">Reference</th>
                  <th className="px-3 py-3 font-medium">Document</th>
                  <th className="px-3 py-3 text-right font-medium">In</th>
                  <th className="px-3 py-3 text-right font-medium">Out</th>
                  <th className="px-3 py-3 text-right font-medium">Rate</th>
                  <th className="px-3 py-3 text-right font-medium">Amount</th>
                  <th className="px-3 py-3 text-right font-medium">Balance</th>
                  <th className="px-3 py-3 font-medium">By</th>
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-hairline bg-canvas font-semibold text-ink">
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2" colSpan={8}>
                    Opening balance
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{qtyText(view.opening)}</td>
                  <td colSpan={2} />
                </tr>
                {view.lines.map((r) => {
                  const isVoid = r.status === "void";
                  const cell = cn("px-3 py-2 text-ink-soft", isVoid && "line-through opacity-60");
                  const number = cn(cell, "whitespace-nowrap text-right tabular-nums");
                  return (
                    <tr key={r.id} className="border-b border-hairline align-top">
                      <td className={cn(cell, "whitespace-nowrap")}>{dateLabel(r.entry_date)}</td>
                      <td className="px-3 py-2">
                        <span className={cn("text-ink", isVoid && "line-through opacity-60")}>{r.reason || "—"}</span>
                        {r.note ? <span className="block text-[0.78rem] text-ink-soft">{r.note}</span> : null}
                        {isVoid ? <span className="block text-[0.78rem] text-danger-ink">{voidedText(r)}</span> : null}
                      </td>
                      <td className={cell}>{r.party || "—"}</td>
                      <td className={cell}>{r.reference_no || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <DocumentRef id={r.document_id} doc={r.inventory_documents} />
                      </td>
                      <td className={number}>{r.direction === "in" ? qtyText(num(r.quantity)) : ""}</td>
                      <td className={number}>{r.direction === "out" ? qtyText(num(r.quantity)) : ""}</td>
                      <td className={number}>{r.rate === null ? "—" : fmtAmt(num(r.rate))}</td>
                      <td className={number}>{r.rate === null ? "—" : fmtAmt(amountOf(r.quantity, r.rate))}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-ink">{isVoid ? "" : qtyText(r.balance)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-[0.8rem] text-ink-soft">{r.created_by_email || "-"}</td>
                      <td className="px-3 py-1.5 text-right">
                        {!isVoid && !r.document_id ? (
                          <EditOnly>
                            {voidingId === r.id ? (
                              <VoidForm label="Confirm void" onVoid={(reason) => voidEntry(r.id, reason)} onCancel={() => setVoidingId(null)} />
                            ) : (
                              <Button variant="ghost" className="px-2.5 text-danger-ink" onClick={() => setVoidingId(r.id)}>
                                Void
                              </Button>
                            )}
                          </EditOnly>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-canvas font-semibold text-ink">
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2" colSpan={4}>
                    Total
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{qtyText(view.totalIn)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qtyText(view.totalOut)}</td>
                  <td colSpan={2} />
                  <td className="px-3 py-2 text-right tabular-nums">{qtyText(view.closing)}</td>
                  <td colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <PrintReport
        title={`Item ledger — ${item.name}`}
        subtitles={[
          pLabel,
          `Unit: ${item.unit}`,
          `Current stock ${qtyText(s.onHand)}`,
          `Average rate ${fmtAmt(s.averageRate)}`,
          `Stock value PKR ${fmtAmt(s.value)}`,
        ]}
        tables={[printTable]}
        landscape
      />
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="p-5">
      <p className="text-[0.8rem] font-medium text-ink-soft">{label}</p>
      <p className="mt-1 text-[1.3rem] font-bold tabular-nums text-ink">{value}</p>
      {hint ? <p className="text-[0.78rem] font-medium text-danger-ink">{hint}</p> : null}
    </Card>
  );
}
