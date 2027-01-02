"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { DOC_KINDS, DOC_KIND_LIST, docModule, type DocKind } from "@/lib/inventory";
import { DocumentForm } from "@/components/inventory/DocumentForm";
import { ButtonLink, Card, PageHeader, Spinner } from "@/components/ui";

/** New Gate In (?type=gate_in), Gate Out (?type=gate_out) or Utilization (?type=utilization). */
export default function NewInventoryDocumentPage() {
  const router = useRouter();
  const { can } = useAuth();
  const canGatepass = can("inventory_gatepass", "add");
  const [kind, setKind] = useState<DocKind | null>(null);

  useEffect(() => {
    void (async () => {
      // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
      const asked = new URLSearchParams(window.location.search).get("type");
      setKind(DOC_KIND_LIST.find((k) => k === asked) ?? (canGatepass ? "gate_out" : "utilization"));
    })();
  }, [canGatepass]);

  if (!kind) return <Spinner label="Loading…" />;
  const info = DOC_KINDS[kind];

  if (!can(docModule(info.type), "add")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">You do not have access to add a {info.label} document.</p>
        <ButtonLink href="/inventory/documents">Back to documents</ButtonLink>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader title={`New ${info.label}`} description="The number is given automatically when you save.">
        <ButtonLink href={info.href} variant="ghost">
          Back to {info.label}
        </ButtonLink>
      </PageHeader>
      <DocumentForm
        kind={kind}
        onSaved={(id) => router.replace(`/inventory/documents/${id}?saved=new`)}
        onCancel={() => router.push(info.href)}
      />
    </div>
  );
}
