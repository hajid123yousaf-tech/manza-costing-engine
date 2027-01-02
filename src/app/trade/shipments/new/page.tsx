"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DIRECTIONS, errorText, loadShipment, type LoadedShipment, type TradeDirection } from "@/lib/trade";
import { ShipmentForm } from "@/components/trade/ShipmentForm";
import { ButtonLink, ErrorNote, PageHeader, Spinner } from "@/components/ui";

/** New export (?type=export), new import (?type=import), or a copy of a shipment (?from=id). */
export default function NewShipmentPage() {
  const router = useRouter();
  const [start, setStart] = useState<{ direction: TradeDirection; copyFrom?: LoadedShipment } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
      const params = new URLSearchParams(window.location.search);
      const from = params.get("from");
      if (!from) return setStart({ direction: params.get("type") === "import" ? "import" : "export" });
      try {
        const copyFrom = await loadShipment(from);
        if (copyFrom) setStart({ direction: copyFrom.shipment.direction, copyFrom });
        else setError("The shipment to duplicate was not found.");
      } catch (e) {
        setError(errorText(e, "Could not load the shipment"));
      }
    })();
  }, []);

  if (!start) return error ? <ErrorNote message={error} /> : <Spinner label="Loading…" />;
  const info = DIRECTIONS[start.direction];
  const copied = start.copyFrom?.shipment;
  return (
    <div>
      <PageHeader
        title={`New ${info.label}`}
        description={
          copied
            ? `Copied from ${copied.shipment_no}. Invoice no, document numbers, dates and costs start empty.`
            : `The shipment is listed under its ${start.direction === "import" ? "supplier invoice no" : "invoice no"}.`
        }
      >
        <ButtonLink href={info.href} variant="ghost">
          Back to {info.list}
        </ButtonLink>
      </PageHeader>
      <ShipmentForm
        direction={start.direction}
        copyFrom={start.copyFrom}
        onSaved={(id) => router.replace(`/trade/shipments/${id}?saved=new`)}
        backHref={copied ? `/trade/shipments/${copied.id}` : info.href}
      />
    </div>
  );
}
