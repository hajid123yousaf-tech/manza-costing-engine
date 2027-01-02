"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { dateLabel, fmtAmt, num, round2, voidedText } from "@/lib/ledgers";
import {
  DOCUMENT_VOIDED,
  DOC_KINDS,
  amountOf,
  clearInventoryCaches,
  docModule,
  kindOf,
  loadDocument,
  qtyText,
  subTypeLabel,
  type InventoryDocumentLine,
  type LoadedDocument,
} from "@/lib/inventory";
import { EditedNote, HistoryDialog, ManagedNote, ShipmentBadge, StatusPill, TABLE_SCROLL, VoidDialog } from "@/components/inventory/InventoryUI";
import { InventoryDocument } from "@/components/inventory/InventoryDocument";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, SectionHeading, Spinner, SuccessNote, cn } from "@/components/ui";

const SAVED_MESSAGES: Record<string, string> = { new: "Document saved.", edit: "Changes saved." };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong").replace(/\.?$/, ".");

export default function InventoryDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const showRates = can("inventory", "view");
  /** undefined while loading, null when there is no such document. */
  const [data, setData] = useState<LoadedDocument | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"void" | "history" | null>(null);
  const [restoring, setRestoring] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await loadDocument(id, showRates));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the document.");
    }
  }, [id, showRates]);

  useEffect(() => {
    void (async () => {
      await load();
      // The form sends ?saved= here. Drop it, so a refresh does not repeat the message.
      const saved = new URLSearchParams(window.location.search).get("saved");
      if (!saved) return;
      setNotice(SAVED_MESSAGES[saved] ?? null);
      window.history.replaceState(null, "", window.location.pathname);
    })();
  }, [load]);

  /** Changes the document itself. Throws when that is refused. */
  async function changeDocument(patch: Record<string, unknown>) {
    const saved = await rowsOf(supabase.from("inventory_documents").update(patch).eq("id", id).select("id"));
    if (saved.length === 0) throw new Error("The document could not be changed.");
  }

  async function voidDocument(reason: string): Promise<string | null> {
    setError(null);
    setNotice(null);
    const updated_at = new Date().toISOString();
    try {
      await changeDocument({ status: "void", void_reason: reason, updated_at });
    } catch (e) {
      return messageOf(e);
    }
    const { error: lineErr } = await supabase
      .from("inventory_entries")
      .update({ status: "void", void_reason: `${DOCUMENT_VOIDED} ${reason}`, updated_at })
      .eq("document_id", id)
      .eq("status", "posted");
    clearInventoryCaches();
    await load();
    // If the lines failed, the Void button stays (see canVoid) so it can be finished.
    if (lineErr) return `The document is void, but its lines are not: ${lineErr.message}. Void it again to finish.`;
    setDialog(null);
    setNotice("Document and its lines voided.");
    return null;
  }

  async function restoreDocument() {
    setError(null);
    setNotice(null);
    setRestoring(true);
    const change = { status: "posted", void_reason: null, updated_at: new Date().toISOString() };
    try {
      // Lines first: if the document itself fails, it is still void and can be restored again.
      await rowsOf(
        supabase
          .from("inventory_entries")
          .update(change)
          .eq("document_id", id)
          .eq("status", "void")
          .like("void_reason", `${DOCUMENT_VOIDED}%`)
          .select("id"),
      );
      await changeDocument(change);
      setNotice("Document restored.");
    } catch (e) {
      setError(`Not fully restored: ${messageOf(e)} Restore it again to finish.`);
    }
    clearInventoryCaches();
    await load();
    setRestoring(false);
  }

  if (!data) {
    return (
      <>
        {error ? <ErrorNote message={error} /> : null}
        {data === null ? (
          <Card className="p-6">
            <p className="mb-4 text-ink">Document not found.</p>
            <ButtonLink href="/inventory/documents">Back to documents</ButtonLink>
          </Card>
        ) : error ? null : (
          <Spinner label="Loading document…" />
        )}
      </>
    );
  }

  const { doc, lines } = data;
  const kind = kindOf(doc);
  const info = DOC_KINDS[kind];
  if (!can(docModule(doc.doc_type), "view")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">You do not have access to this document.</p>
        <ButtonLink href="/inventory/documents">Back to documents</ButtonLink>
      </Card>
    );
  }
  /** A shipment's document is only changed by unposting the shipment. Its lines carry the shipment number. */
  const shipmentNo = doc.shipment_id ? (lines[0]?.reference_no ?? null) : null;
  const canEdit = !doc.shipment_id && can(docModule(doc.doc_type), "edit");
  const posted = lines.filter((l) => l.status === "posted");
  const canVoid = doc.status === "posted" || posted.length > 0;
  const total = round2(posted.reduce((s, l) => s + amountOf(l.quantity, l.rate ?? null), 0));
  /** Lines taken off the document are not printed. A void document prints the lines it was voided with. */
  const wasOnDocument = (l: InventoryDocumentLine) =>
    l.status === "posted" || (doc.status === "void" && (!!l.void_reason?.startsWith(DOCUMENT_VOIDED) || l.void_reason === doc.void_reason));

  const details = [
    { label: "Date", value: dateLabel(doc.doc_date) },
    { label: info.supplierLabel, value: kind === "utilization" ? doc.supplier_name : (doc.supplier_name ?? doc.destination) },
    ...(kind === "utilization" ? [{ label: "Used for", value: doc.destination }] : []),
    { label: "Vehicle no", value: doc.vehicle_no },
    { label: "Driver name", value: doc.driver_name },
    { label: "Reference", value: doc.reference },
    { label: "Remarks", value: doc.remarks },
    { label: "Created by", value: doc.created_by_email },
  ];

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={doc.doc_no}>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonLink href={info.href} variant="ghost">
              Back to {info.label}
            </ButtonLink>
            <Button onClick={() => setDialog("history")}>History</Button>
            {canEdit && doc.status === "void" ? (
              <Button disabled={restoring} onClick={() => void restoreDocument()}>
                {restoring ? "Restoring…" : "Restore"}
              </Button>
            ) : null}
            {canEdit && canVoid ? (
              <Button variant="danger" onClick={() => setDialog("void")}>
                Void
              </Button>
            ) : null}
            {canEdit && doc.status === "posted" ? <ButtonLink href={`/inventory/documents/${id}/edit`}>Edit</ButtonLink> : null}
            <Button variant="primary" onClick={() => window.print()}>
              <Printer size={16} /> Print
            </Button>
          </div>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        <Card className="mb-6 p-6">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Pill tone="dark">{info.label}</Pill>
            <StatusPill status={doc.status} />
            <ShipmentBadge id={doc.shipment_id} no={shipmentNo} direction={doc.direction} />
          </div>
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-[0.9rem] sm:grid-cols-2 lg:grid-cols-4">
            {details.map((d) => (
              <div key={d.label} className="min-w-0">
                <dt className="text-[0.78rem] text-ink-soft">{d.label}</dt>
                <dd className="break-words text-ink">{d.value || "-"}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-3">
            {doc.status === "void" ? <p className="text-[0.85rem] text-danger-ink">{voidedText(doc)}</p> : null}
            {doc.shipment_id ? <ManagedNote id={doc.shipment_id} no={shipmentNo} status={doc.status} /> : <EditedNote record={doc} />}
          </div>
        </Card>

        <SectionHeading title="Lines" />
        <Card className="overflow-hidden">
          <div className={TABLE_SCROLL}>
            <table className="w-full text-left text-[0.9rem]">
              <thead>
                <tr className="text-[0.78rem] text-ink-soft">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 text-right font-medium">Quantity</th>
                  {showRates ? (
                    <>
                      <th className="px-4 py-3 text-right font-medium">Rate (PKR)</th>
                      <th className="px-4 py-3 text-right font-medium">Amount (PKR)</th>
                    </>
                  ) : null}
                  <th className="px-4 py-3 font-medium">Note</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const isVoid = l.status === "void";
                  const cell = cn("px-4 py-2.5 text-ink-soft", isVoid && "line-through opacity-60");
                  const number = cn(cell, "whitespace-nowrap text-right tabular-nums");
                  return (
                    <tr key={l.id} className="border-b border-hairline align-top last:border-0">
                      <td className="px-4 py-2.5">
                        <span className={cn("font-medium text-ink", isVoid && "line-through opacity-60")}>{l.inventory_items.name}</span>
                        {isVoid ? <span className="block text-[0.78rem] text-danger-ink">{voidedText(l)}</span> : null}
                      </td>
                      <td className={cell}>{subTypeLabel(l.inventory_items) ?? "-"}</td>
                      <td className={number}>
                        {qtyText(num(l.quantity))} {l.inventory_items.unit}
                      </td>
                      {showRates ? (
                        <>
                          <td className={number}>{l.rate == null ? "-" : fmtAmt(num(l.rate))}</td>
                          <td className={number}>{l.rate == null ? "-" : fmtAmt(amountOf(l.quantity, l.rate))}</td>
                        </>
                      ) : null}
                      <td className={cell}>{l.note || "-"}</td>
                    </tr>
                  );
                })}
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={showRates ? 6 : 4} className="px-4 py-8 text-center text-ink-soft">
                      No lines on this document.
                    </td>
                  </tr>
                ) : showRates ? (
                  <tr className="bg-canvas font-semibold text-ink">
                    <td className="px-4 py-2.5" colSpan={4}>
                      Total
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{fmtAmt(total)}</td>
                    <td />
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {dialog === "void" ? (
        <VoidDialog
          title={`Void ${doc.doc_no}`}
          text="Void this document and all its lines? They will no longer count in the stock."
          confirmLabel="Void document"
          onVoid={voidDocument}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "history" ? <HistoryDialog table="inventory_documents" id={id} title={doc.doc_no} onClose={() => setDialog(null)} /> : null}

      <div className="hidden print:block">
        <InventoryDocument doc={doc} lines={lines.filter(wasOnDocument)} showRates={showRates} />
      </div>
    </>
  );
}
