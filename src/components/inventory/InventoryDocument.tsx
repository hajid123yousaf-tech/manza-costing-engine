import Image from "next/image";
import { fmtAmt, num, round2 } from "@/lib/ledgers";
import { DOC_TYPES, amountOf, qtyText, type DocType, type InventoryStatus } from "@/lib/inventory";
import { longDate } from "@/components/QuotationDocument";

export interface InventoryDocumentData {
  id: string;
  doc_type: DocType;
  doc_no: string;
  doc_date: string;
  reference: string | null;
  vehicle_no: string | null;
  driver_name: string | null;
  destination: string | null;
  remarks: string | null;
  status: InventoryStatus;
  void_reason: string | null;
  created_by_email: string | null;
  voided_by_email: string | null;
  voided_at: string | null;
}

export interface InventoryDocumentLine {
  id: string;
  quantity: number;
  /** Not loaded for users without stock access. */
  rate?: number | null;
  status: InventoryStatus;
  inventory_items: { name: string; unit: string };
}

const LINES_PER_PAGE = 12;

/** The printable A4 gatepass / utilization, in the quotation's letterhead style. Long documents run over several pages. */
export function InventoryDocument({
  doc,
  lines,
  showRates,
}: {
  doc: InventoryDocumentData;
  lines: InventoryDocumentLine[];
  /** False for users without stock access: the rate, amount and total are left out. */
  showRates: boolean;
}) {
  const pages = Array.from({ length: Math.max(1, Math.ceil(lines.length / LINES_PER_PAGE)) }, (_, i) =>
    lines.slice(i * LINES_PER_PAGE, (i + 1) * LINES_PER_PAGE),
  );
  const total = round2(lines.reduce((s, l) => s + amountOf(l.quantity, l.rate ?? null), 0));
  const [y, m, d] = doc.doc_date.split("-").map(Number);
  const details = [
    { label: "Document no.", value: doc.doc_no },
    { label: "Date", value: longDate(new Date(y, m - 1, d)) },
    { label: "Container / reference", value: doc.reference },
    { label: "Destination", value: doc.destination },
    { label: "Vehicle no.", value: doc.vehicle_no },
    { label: "Driver", value: doc.driver_name },
  ];

  return (
    <div className="space-y-6 overflow-x-auto print:space-y-0 print:overflow-visible">
      {pages.map((page, p) => (
        <article key={p} className="inventory-doc mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white text-[#1f2937] shadow-sm">
          <header className="flex items-center justify-between bg-[#1F3A5F] px-[20mm] py-[8mm] text-white">
            <div>
              <Image src="/manza-logo-white.png" alt="Manza Textile Mills" width={180} height={54} unoptimized className="h-[54px] w-auto" />
              <p className="mt-2 text-[0.72rem]">Manza Textile Mills, 67-Sadhar, 15 KM Jhang Road, Faisalabad</p>
            </div>
            <div className="text-right">
              <p className="text-[1.35rem] font-bold leading-tight tracking-wide">{DOC_TYPES[doc.doc_type].title}</p>
              <p className="mt-1.5 text-[0.85rem]">{doc.doc_no}</p>
              {pages.length > 1 ? (
                <p className="text-[0.75rem]">
                  Page {p + 1} of {pages.length}
                </p>
              ) : null}
            </div>
          </header>

          <div className="flex flex-1 flex-col px-[20mm] py-[8mm]">
            {doc.status === "void" ? (
              <p className="mb-4 border-2 border-[#b91c1c] px-3 py-1.5 text-center text-[0.9rem] font-bold text-[#b91c1c]">
                VOID{doc.void_reason ? `: ${doc.void_reason}` : ""}
              </p>
            ) : null}

            <dl className="mb-5 grid grid-cols-2 gap-x-8 gap-y-1.5 text-[0.85rem]">
              {details.map((x) => (
                <div key={x.label} className="flex gap-2">
                  <dt className="w-[36mm] shrink-0 font-bold text-[#1F3A5F]">{x.label}</dt>
                  <dd className="min-w-0 break-words">{x.value || "—"}</dd>
                </div>
              ))}
              {doc.remarks ? (
                <div className="col-span-2 flex gap-2">
                  <dt className="w-[36mm] shrink-0 font-bold text-[#1F3A5F]">Remarks</dt>
                  <dd className="min-w-0 break-words">{doc.remarks}</dd>
                </div>
              ) : null}
            </dl>

            <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.85rem]">
              <thead>
                <tr className="bg-[#1F3A5F] text-left font-bold text-white">
                  <th className="px-3 py-2">No.</th>
                  <th className="px-3 py-2">Item</th>
                  <th className="px-3 py-2">Unit</th>
                  <th className="px-3 py-2 text-right">Quantity</th>
                  {showRates ? (
                    <>
                      <th className="px-3 py-2 text-right">Rate (PKR)</th>
                      <th className="px-3 py-2 text-right">Amount (PKR)</th>
                    </>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {page.map((l, i) => (
                  <tr key={l.id} className={i % 2 === 1 ? "bg-[#EEF2F8]" : "bg-white"}>
                    <td className="px-3 py-1.5">{p * LINES_PER_PAGE + i + 1}</td>
                    <td className="px-3 py-1.5">{l.inventory_items.name}</td>
                    <td className="px-3 py-1.5">{l.inventory_items.unit}</td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{qtyText(num(l.quantity))}</td>
                    {showRates ? (
                      <>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{l.rate == null ? "-" : fmtAmt(num(l.rate))}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                          {l.rate == null ? "-" : fmtAmt(amountOf(l.quantity, l.rate))}
                        </td>
                      </>
                    ) : null}
                  </tr>
                ))}
                {showRates && p === pages.length - 1 ? (
                  <tr className="border-t-2 border-[#1F3A5F] font-bold text-[#1F3A5F]">
                    <td className="px-3 py-2" colSpan={5}>
                      Total
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{fmtAmt(total)}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>

            {p === pages.length - 1 ? (
              <div className="mt-auto grid grid-cols-3 gap-6 pt-8">
                {["Prepared by", "Approved by", "Received by"].map((s) => (
                  <div key={s} className="flex h-[24mm] flex-col items-center justify-end border border-[#1F3A5F] pb-1.5 text-[0.78rem] font-bold text-[#1F3A5F]">
                    {s}
                    {s === "Prepared by" ? (
                      <span className="max-w-full break-all px-1 text-center text-[0.68rem] font-normal leading-tight">{doc.created_by_email || "-"}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <footer className="bg-[#1F3A5F] px-[10mm] py-[4mm] text-center text-[0.7rem] text-white">
            Manza Textile Mills | 67-Sadhar, 15 KM Jhang Road, Faisalabad | Manzadocs@gmail.com | +92-41-2518216
          </footer>
        </article>
      ))}
    </div>
  );
}
