"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Printer } from "lucide-react";
import { clearCache } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { fetchAllPages } from "@/lib/ledgersData";
import { voidedText } from "@/lib/ledgers";
import { DOC_TYPES, docModule } from "@/lib/inventory";
import { VoidForm } from "@/components/inventory/InventoryUI";
import { InventoryDocument, type InventoryDocumentData, type InventoryDocumentLine } from "@/components/inventory/InventoryDocument";
import { Button, ButtonLink, Card, ErrorNote, PageHeader, Pill, Spinner, SuccessNote } from "@/components/ui";

export default function InventoryDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const showRates = can("inventory", "view");
  const [data, setData] = useState<{ doc: InventoryDocumentData; lines: InventoryDocumentLine[] } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  const load = useCallback(async () => {
    try {
      const [docRes, lines] = await Promise.all([
        supabase
          .from("inventory_documents")
          .select("id, doc_type, doc_no, doc_date, reference, vehicle_no, driver_name, destination, remarks, status, void_reason, created_by_email, voided_by_email, voided_at")
          .eq("id", id)
          .maybeSingle(),
        fetchAllPages<InventoryDocumentLine>(
          "inventory_entries",
          showRates ? "id, quantity, rate, status, inventory_items(name, unit)" : "id, quantity, status, inventory_items(name, unit)",
          ["created_at", "id"],
          (q) => q.eq("document_id", id),
        ),
      ]);
      if (docRes.error) throw new Error(docRes.error.message);
      if (docRes.data) setData({ doc: docRes.data as InventoryDocumentData, lines });
      else setNotFound(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the document.");
    }
  }, [id, showRates]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function voidDocument(reason: string) {
    setError(null);
    setNotice(null);
    const change = { status: "void", void_reason: reason };
    const { error: docErr } = await supabase.from("inventory_documents").update(change).eq("id", id).select("id").single();
    if (docErr) {
      setError(docErr.message);
      return;
    }
    const { error: lineErr } = await supabase.from("inventory_entries").update(change).eq("document_id", id).eq("status", "posted");
    clearCache("inventory_entries");
    // If the lines failed, the Void button stays (see canVoid) so it can be finished.
    if (lineErr) setError(`The document is void, but its entries are not: ${lineErr.message}. Void it again to finish.`);
    else {
      setVoiding(false);
      setNotice("Document and its entries voided.");
    }
    await load();
  }

  if (!data) {
    return (
      <>
        {error ? <ErrorNote message={error} /> : null}
        {notFound ? (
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
  if (!can(docModule(doc.doc_type), "view")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">You do not have access to this document.</p>
        <ButtonLink href="/inventory/documents">Back to documents</ButtonLink>
      </Card>
    );
  }
  const canVoid = doc.status === "posted" || lines.some((l) => l.status === "posted");

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={doc.doc_no} description={DOC_TYPES[doc.doc_type].label}>
          <Pill tone={doc.status === "void" ? "neutral" : "mint"}>{doc.status === "void" ? "Void" : "Posted"}</Pill>
          <ButtonLink href="/inventory/documents" variant="ghost">
            Back to documents
          </ButtonLink>
          {canVoid && !voiding && can(docModule(doc.doc_type), "edit") ? (
            <Button variant="danger" onClick={() => setVoiding(true)}>
              Void
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => window.print()}>
            <Printer size={16} /> Print
          </Button>
        </PageHeader>
        <div className="mb-5 text-[0.88rem] text-ink-soft">
          <p>Created by {doc.created_by_email || "-"}</p>
          {doc.status === "void" ? <p className="text-danger-ink">{voidedText(doc)}</p> : null}
        </div>
        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}
        {voiding ? (
          <Card className="mb-6 max-w-md p-5">
            <p className="mb-3 text-[0.9rem] text-ink">Void this document and all its entries? The stock goes back up.</p>
            <VoidForm label="Void document" onVoid={voidDocument} onCancel={() => setVoiding(false)} />
          </Card>
        ) : null}
      </div>
      <InventoryDocument doc={doc} lines={lines} showRates={showRates} />
    </>
  );
}
