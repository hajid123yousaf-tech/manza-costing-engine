"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { docModule, kindOf, loadDocument, type LoadedDocument } from "@/lib/inventory";
import { DocumentForm } from "@/components/inventory/DocumentForm";
import { ButtonLink, Card, ErrorNote, PageHeader, Spinner } from "@/components/ui";

export default function EditInventoryDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  const withRates = can("inventory", "view");
  /** undefined while loading, null when there is no such document. */
  const [data, setData] = useState<LoadedDocument | null | undefined>(undefined);
  /** A new number starts the form again from what is saved. */
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const here = `/inventory/documents/${id}`;

  const load = useCallback(async () => {
    try {
      setData(await loadDocument(id, withRates));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the document.");
    }
  }, [id, withRates]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  if (data === undefined) return error ? <ErrorNote message={error} /> : <Spinner label="Loading document…" />;

  if (!data || data.doc.shipment_id || data.doc.status === "void" || !can(docModule(data.doc.doc_type), "edit")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">
          {!data ? "Document not found." : data.doc.shipment_id ? "This document is managed by a shipment. Unpost it there to change it." : data.doc.status === "void" ? "This document is void. Restore it before editing." : "You do not have access to edit this document."}
        </p>
        <ButtonLink href={data ? here : "/inventory/documents"}>{data ? "Back to the document" : "Back to documents"}</ButtonLink>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader title={`Edit ${data.doc.doc_no}`}>
        <ButtonLink href={here} variant="ghost">
          Back to the document
        </ButtonLink>
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}
      <DocumentForm
        key={version}
        kind={kindOf(data.doc)}
        existing={data}
        onSaved={(_, changed) => router.replace(changed ? `${here}?saved=edit` : here)}
        onPartlySaved={(message) => {
          setError(message);
          setData(undefined);
          void load();
          window.scrollTo({ top: 0 });
        }}
        onCancel={() => router.push(here)}
      />
    </div>
  );
}
