"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { clearInventoryCaches, qtyText, subTypeLabel } from "@/lib/inventory";
import { dateLabel, fmtAmt, num } from "@/lib/ledgers";
import { clearShipments, landedRates, type LoadedShipment } from "@/lib/trade";
import { TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { ConfirmDialog } from "@/components/trade/TradeUI";
import { Button, Card, Pill, cn } from "@/components/ui";

/** Posts the linked lines of a shipment to the stock, and takes them back. The database does both in one go. */
export function InventoryTab({
  data,
  onChanged,
  onSetReceived,
}: {
  data: LoadedShipment;
  /** Loads the shipment again. */
  onChanged: () => Promise<void>;
  /** Sets the stage to received. Left out when the user may not do it. */
  onSetReceived?: () => void;
}) {
  const { shipment: s, lines } = data;
  const { can } = useAuth();
  const canEdit = can("trade", "edit");
  const [confirming, setConfirming] = useState<"post" | "unpost" | null>(null);
  /** Offers the next stage once, right after posting an import. */
  const [offerStage, setOfferStage] = useState(false);

  const isImport = s.direction === "import";
  const documentName = isImport ? "Gate In" : "Gate Out";
  const posted = !!s.inventory_doc_id;
  const doc = s.inventory_documents.find((d) => d.id === s.inventory_doc_id);
  const linked = lines.filter((l) => l.item_id);
  const itemCount = new Set(linked.map((l) => l.item_id)).size;
  const items = `${itemCount} ${itemCount === 1 ? "item" : "items"}`;
  /** Only a preview: the entries keep the rate they were posted with, even when the costs are changed later. */
  const rates = isImport && !posted ? landedRates(s, lines) : null;

  async function run(action: "post" | "unpost"): Promise<string | null> {
    const { error } = await supabase.rpc(action === "post" ? "trade_post_inventory" : "trade_unpost_inventory", { p_id: s.id });
    if (error) return error.message;
    clearInventoryCaches();
    clearShipments();
    await onChanged();
    setConfirming(null);
    setOfferStage(action === "post" && isImport && s.stage !== "received" && s.stage !== "closed");
    return null;
  }

  return (
    <div className="space-y-4">
      {posted ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="text-[0.9rem] text-ink">
            <span className="inline-flex items-center rounded-full border border-[#bbe7cf] bg-[#effaf3] px-2.5 py-0.5 text-[0.78rem] font-medium text-[#15803d]">
              Posted to inventory
            </span>
            <p className="mt-2">
              {documentName} document{" "}
              {doc ? (
                <Link href={`/inventory/documents/${doc.id}`} className="font-semibold underline underline-offset-2">
                  {doc.doc_no}
                </Link>
              ) : (
                <span className="text-ink-soft">(you need Gatepass access to see its number)</span>
              )}
              {s.inventory_posted_at ? `, posted on ${dateLabel(s.inventory_posted_at.slice(0, 10))}` : ""}
            </p>
          </div>
          {canEdit ? (
            <Button variant="danger" onClick={() => setConfirming("unpost")}>
              Unpost from inventory
            </Button>
          ) : null}
        </Card>
      ) : null}

      {posted && offerStage && onSetReceived ? (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-[0.9rem] text-ink">The goods are in stock. Set the stage to Received?</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setOfferStage(false)}>
              Not now
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setOfferStage(false);
                onSetReceived();
              }}
            >
              Set to Received
            </Button>
          </div>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <div className={TABLE_SCROLL}>
          <table className="w-full text-left text-[0.88rem]">
            <thead>
              <tr className="text-[0.78rem] text-ink-soft">
                <th className="px-4 py-3 font-medium">No</th>
                <th className="px-4 py-3 font-medium">Description</th>
                <th className="px-4 py-3 font-medium">Inventory item</th>
                <th className="px-4 py-3 text-right font-medium">Quantity</th>
                <th className="px-4 py-3 font-medium">Unit</th>
                {rates ? <th className="px-4 py-3 text-right font-medium">Landed cost per unit (PKR, estimated)</th> : null}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const item = l.inventory_items;
                const type = item ? subTypeLabel(item) : null;
                const otherUnit = item && item.unit.trim().toLowerCase() !== l.unit.trim().toLowerCase();
                const rate = rates?.get(l.id);
                return (
                  <tr key={l.id} className="border-b border-hairline align-top last:border-0">
                    <td className="px-4 py-2.5 text-ink-soft">{i + 1}</td>
                    <td className="px-4 py-2.5 text-ink">{l.description}</td>
                    <td className="px-4 py-2.5">
                      {!l.item_id ? (
                        <span className="rounded-full bg-draft-bg px-2.5 py-0.5 text-[0.78rem] font-medium text-draft-ink">Not linked</span>
                      ) : item ? (
                        <span className="text-ink">
                          {item.name} {type ? <Pill>{type}</Pill> : null}
                        </span>
                      ) : (
                        <span className="text-ink-soft">Linked</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink">{qtyText(num(l.quantity))}</td>
                    <td className="px-4 py-2.5 text-ink-soft">
                      {l.unit}
                      {otherUnit ? <span className="block text-[0.78rem] font-medium text-draft-ink">The stock of this item is in {item.unit}</span> : null}
                    </td>
                    {rates ? (
                      <td className={cn("whitespace-nowrap px-4 py-2.5 text-right tabular-nums", rate === undefined ? "text-ink-soft" : "text-ink")}>
                        {rate === undefined ? "-" : fmtAmt(rate)}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {rates && linked.length > 0 && linked.length < lines.length ? (
        <p className="text-[0.84rem] text-ink-soft">All costs are shared over the linked lines only.</p>
      ) : null}

      {!posted && canEdit && s.status === "posted" ? (
        <div>
          <Button variant="primary" disabled={linked.length === 0} onClick={() => setConfirming("post")}>
            {isImport ? "Receive into inventory (Gate In)" : "Dispatch from inventory (Gate Out)"}
          </Button>
          {linked.length === 0 ? (
            <p className="mt-2 text-[0.84rem] text-ink-soft">Link at least one line to an inventory item first. Use Edit to choose the items.</p>
          ) : null}
        </div>
      ) : null}

      {confirming === "post" ? (
        <ConfirmDialog
          title={isImport ? "Receive into inventory" : "Dispatch from inventory"}
          text={
            isImport
              ? `This will create a Gate In document and add ${items} to stock.`
              : `This will create a Gate Out document and take ${items} out of stock.`
          }
          confirmLabel={`Create ${documentName}`}
          onConfirm={() => run("post")}
          onClose={() => setConfirming(null)}
        />
      ) : null}
      {confirming === "unpost" ? (
        <ConfirmDialog
          title="Unpost from inventory"
          text={`The ${documentName} document and its stock entries will be voided, so they no longer count in the stock. You can then change the lines and post again.`}
          confirmLabel="Unpost"
          danger
          onConfirm={() => run("unpost")}
          onClose={() => setConfirming(null)}
        />
      ) : null}
    </div>
  );
}
