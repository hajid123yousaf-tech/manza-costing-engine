"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { EditOnly } from "@/lib/auth";
import { dateLabel, fmtAmt, inPeriod, num, periodLabel, voidedText, type ReportTable } from "@/lib/ledgers";
import { fetchAllPages } from "@/lib/ledgersData";
import {
  ITEM_COLUMNS,
  amountOf,
  categoryLabel,
  cleanItem,
  clearInventoryCaches,
  computeStock,
  isImported,
  isLow,
  qtyText,
  reasonLabel,
  roundQty,
  subTypeLabel,
  type InventoryItem,
  type RecordStamps,
} from "@/lib/inventory";
import { ENTRY_COLUMNS, EntryActions, type EntryRow } from "@/components/inventory/EntryActions";
import { DocumentRef, EditedNote, HistoryDialog, ItemForm, ShipmentBadge, TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PeriodFilter, PrintReport, TwoStepButton, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner, SuccessNote, cn } from "@/components/ui";
import { usePagedRows } from "@/components/usePagedRows";

type Item = InventoryItem & RecordStamps & { notes: string | null };

interface Loaded {
  item: Item;
  /** Every entry of the item, oldest first. The chosen dates are picked from these. */
  entries: EntryRow[];
}

const NO_LINES: (EntryRow & { balance: number })[] = [];
const ORDER = ["entry_date", "created_at", "id"];

export default function InventoryItemPage() {
  const { id } = useParams<{ id: string }>();
  const [period, setPeriod] = usePeriod("all");
  const { mode: printing, print } = usePrintMode("report");
  const [data, setData] = useState<Loaded | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const fetchData = useCallback(async (): Promise<Loaded | null> => {
    const [itemRes, entries] = await Promise.all([
      supabase.from("inventory_items").select(`${ITEM_COLUMNS}, notes, created_at, updated_at, created_by_email, updated_by_email`).eq("id", id).maybeSingle(),
      fetchAllPages<EntryRow>("inventory_entries", ENTRY_COLUMNS, ORDER, (q) => q.eq("item_id", id)),
    ]);
    if (itemRes.error) throw new Error(itemRes.error.message);
    if (!itemRes.data) return null;
    return { item: cleanItem(itemRes.data as unknown as Item), entries };
  }, [id]);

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

  const stock = useMemo(() => {
    if (!data) return null;
    return { ...data.item, ...computeStock(data.item, data.entries.filter((e) => e.status === "posted")) };
  }, [data]);

  /** Posted stock from import shipments, whatever the chosen dates. */
  const imported = useMemo(() => {
    const entries = (data?.entries ?? []).filter((e) => e.status === "posted" && isImported(e));
    return { quantity: roundQty(entries.reduce((sum, e) => sum + num(e.quantity), 0)), shipments: new Set(entries.map((e) => e.shipment_id)).size };
  }, [data]);

  const view = useMemo(() => {
    if (!data) return null;
    const { item, entries } = data;
    const from = period.from;
    const lines: (EntryRow & { balance: number })[] = [];
    let before = 0;
    let opening = roundQty(item.opening_qty);
    let balance = opening;
    let totalIn = 0;
    let totalOut = 0;
    // Entries are oldest first, so everything before the period is added up before its first line.
    for (const r of entries) {
      // Void entries stay listed but never change the balance.
      const counts = r.status === "posted";
      const qty = num(r.quantity);
      const signed = r.direction === "in" ? qty : -qty;
      if (from && r.entry_date < from) {
        if (counts) before += signed;
        opening = roundQty(item.opening_qty + before);
        balance = opening;
        continue;
      }
      if (!inPeriod(r.entry_date, period)) continue;
      if (counts) {
        balance = roundQty(balance + signed);
        if (r.direction === "in") totalIn += qty;
        else totalOut += qty;
      }
      lines.push({ ...r, balance });
    }
    return { opening, lines, totalIn: roundQty(totalIn), totalOut: roundQty(totalOut), closing: balance };
  }, [data, period]);
  const paged = usePagedRows(view?.lines ?? NO_LINES, period);

  /** After a change: load the item and its entries again. */
  function changed(message: string) {
    setNotice(message);
    setReloads((n) => n + 1);
  }

  async function setActive(is_active: boolean) {
    setNotice(null);
    setSaving(true);
    const { error: err } = await supabase
      .from("inventory_items")
      .update({ is_active, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id")
      .single();
    clearInventoryCaches();
    setSaving(false);
    if (err) setError(err.message);
    else changed(is_active ? "Item activated." : "Item deactivated.");
  }

  if (!data || !view || !stock) {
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
  const s = stock;
  const pLabel = periodLabel(period);
  /** Every line of the period. Called only while printing. */
  const buildPrintTable = (): ReportTable => ({
    headers: ["Date", "Reason", "Party", "Reference", "Document", "In", "Out", "Rate", "Amount", "Balance"],
    numeric: [false, false, false, false, false, true, true, true, true, true],
    rows: [
      { cells: [null, "Opening balance", null, null, null, null, null, null, null, qtyText(view.opening)], kind: "total" },
      ...view.lines.map((r) => ({
        kind: r.status === "void" ? ("void" as const) : undefined,
        cells: [
          dateLabel(r.entry_date),
          r.reason ? reasonLabel(r.reason) : "",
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
  });

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={item.name} description={[categoryLabel(item.category), subTypeLabel(item), `Unit: ${item.unit}`, item.notes].filter(Boolean).join(" · ")}>
          <div className="flex flex-wrap items-center gap-2">
            {!item.is_active ? <Pill>Inactive</Pill> : null}
            <ButtonLink href="/inventory" variant="ghost">
              All items
            </ButtonLink>
            <Button onClick={() => setShowHistory(true)}>History</Button>
            <EditOnly>
              {item.is_active ? (
                <TwoStepButton label="Deactivate" confirmLabel="Confirm deactivate" disabled={saving} onConfirm={() => void setActive(false)} />
              ) : (
                <Button disabled={saving} onClick={() => void setActive(true)}>
                  Activate
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => {
                  setNotice(null);
                  setEditing(true);
                }}
              >
                Edit item
              </Button>
            </EditOnly>
          </div>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        {editing ? (
          <ItemForm
            item={item}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              changed("Item saved.");
            }}
          />
        ) : null}

        <div className="mb-3">
          <EditedNote record={item} />
          {imported.shipments > 0 ? (
            <p className="text-[0.9rem] text-ink">
              Imported so far: {qtyText(imported.quantity)} {item.unit} from {imported.shipments} {imported.shipments === 1 ? "shipment" : "shipments"}
            </p>
          ) : null}
        </div>
        <div className="mb-6 grid grid-cols-2 gap-5 lg:grid-cols-3">
          <Stat label={`Current stock (${item.unit})`} value={qtyText(s.onHand)} hint={isLow(s) ? `Low stock: minimum is ${qtyText(num(s.min_level))}` : undefined} />
          <Stat label="Stock value (PKR)" value={fmtAmt(s.value)} />
          <Stat label="Average rate" value={fmtAmt(s.averageRate)} />
          <Stat label="Last rate" value={s.lastRate === null ? "-" : fmtAmt(s.lastRate)} />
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
            <Button onClick={() => print()}>
              <Printer size={16} /> Print
            </Button>
          }
        />
        <Card className="overflow-hidden">
          <div className={TABLE_SCROLL}>
            <table className="w-full text-left text-[0.88rem]">
              <thead>
                <tr className="text-[0.78rem] text-ink-soft">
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
                {paged.page === 0 ? (
                  <tr className="border-b border-hairline bg-canvas font-semibold text-ink">
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2" colSpan={8}>
                      Opening balance
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{qtyText(view.opening)}</td>
                    <td colSpan={2} />
                  </tr>
                ) : null}
                {paged.rows.map((r) => {
                  const isVoid = r.status === "void";
                  const cell = cn("px-3 py-2 text-ink-soft", isVoid && "line-through opacity-60");
                  const number = cn(cell, "whitespace-nowrap text-right tabular-nums");
                  return (
                    <tr key={r.id} className="border-b border-hairline align-top">
                      <td className={cn(cell, "whitespace-nowrap")}>{dateLabel(r.entry_date)}</td>
                      <td className="px-3 py-2">
                        <span className={cn("text-ink", isVoid && "line-through opacity-60")}>{reasonLabel(r.reason)}</span>{" "}
                        <ShipmentBadge id={r.shipment_id} no={r.reference_no} direction={r.direction} />
                        {r.note ? <span className="block text-[0.78rem] text-ink-soft">{r.note}</span> : null}
                        {isVoid ? <span className="block text-[0.78rem] text-danger-ink">{voidedText(r)}</span> : null}
                        <EditedNote record={r} />
                      </td>
                      <td className={cell}>{r.party || "-"}</td>
                      <td className={cell}>{r.reference_no || "-"}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <DocumentRef id={r.document_id} doc={r.inventory_documents} />
                      </td>
                      <td className={number}>{r.direction === "in" ? qtyText(num(r.quantity)) : ""}</td>
                      <td className={number}>{r.direction === "out" ? qtyText(num(r.quantity)) : ""}</td>
                      <td className={number}>{r.rate === null ? "-" : fmtAmt(num(r.rate))}</td>
                      <td className={number}>{r.rate === null ? "-" : fmtAmt(amountOf(r.quantity, r.rate))}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-ink">{isVoid ? "" : qtyText(r.balance)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-[0.8rem] text-ink-soft">{r.created_by_email || "-"}</td>
                      <td className="whitespace-nowrap px-2 py-1">
                        <EntryActions entry={r} itemName={item.name} onDone={changed} />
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
        {paged.pager}
      </div>

      {showHistory ? <HistoryDialog table="inventory_items" id={item.id} title={item.name} onClose={() => setShowHistory(false)} /> : null}

      {printing ? (
      <PrintReport
        title={`Item ledger: ${item.name}`}
        subtitles={[
          pLabel,
          `Unit: ${item.unit}`,
          `Current stock ${qtyText(s.onHand)}`,
          `Average rate ${fmtAmt(s.averageRate)}`,
          `Stock value PKR ${fmtAmt(s.value)}`,
        ]}
        tables={[buildPrintTable()]}
        landscape
      />
      ) : null}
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
