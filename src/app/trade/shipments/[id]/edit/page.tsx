"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { errorText, loadShipment, type LoadedShipment } from "@/lib/trade";
import { ShipmentForm } from "@/components/trade/ShipmentForm";
import { ButtonLink, Card, ErrorNote, PageHeader, Spinner } from "@/components/ui";

export default function EditShipmentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useAuth();
  /** undefined while loading, null when there is no such shipment. */
  const [data, setData] = useState<LoadedShipment | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const here = `/trade/shipments/${id}`;

  const load = useCallback(async () => {
    try {
      setData(await loadShipment(id));
    } catch (e) {
      setError(errorText(e, "Could not load the shipment"));
    }
  }, [id]);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  if (data === undefined) return error ? <ErrorNote message={error} /> : <Spinner label="Loading shipment…" />;

  if (!data || data.shipment.status === "void" || !can("trade", "edit")) {
    return (
      <Card className="p-6">
        <p className="mb-4 text-ink">
          {!data
            ? "Shipment not found."
            : data.shipment.status === "void"
              ? "This shipment is void. Restore it before editing."
              : "You do not have access to edit this shipment."}
        </p>
        <ButtonLink href={data ? here : "/trade"}>{data ? "Back to the shipment" : "Back to the overview"}</ButtonLink>
      </Card>
    );
  }

  return (
    <div>
      <PageHeader title={`Edit ${data.shipment.shipment_no}`}>
        <ButtonLink href={here} variant="ghost">
          Back to the shipment
        </ButtonLink>
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}
      <ShipmentForm
        direction={data.shipment.direction}
        existing={data}
        onSaved={(_, changed) => router.replace(changed ? `${here}?saved=edit` : here)}
        onPartlySaved={(message) => {
          // Unmounts the form, so it starts again from what is saved.
          setError(message);
          setData(undefined);
          void load();
          window.scrollTo({ top: 0 });
        }}
        backHref={here}
      />
    </div>
  );
}
