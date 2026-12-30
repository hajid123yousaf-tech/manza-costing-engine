import type { ReactNode } from "react";
import Image from "next/image";

export type PriceTerm = "FOB" | "CNF" | "CIF";
export const PRICE_TERMS: PriceTerm[] = ["FOB", "CNF", "CIF"];
export const ORIGIN_PORT = "Karachi";

export const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
export const toNum = (s: string) => (Number.isFinite(Number(s)) ? Number(s) : 0);

/** Two decimals, or three when the price has a third decimal. */
function usdFormat(n: number, grouping: boolean): string {
  const r3 = Math.round(n * 1000) / 1000;
  const decimals = Math.abs(r3 * 100 - Math.round(r3 * 100)) > 1e-6 ? 3 : 2;
  return r3.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping });
}
/** Plain number for the price input. */
export const usdDigits = (n: number) => usdFormat(n, false);
export const priceText = (n: number, currency: string) => `${currency} ${usdFormat(n, true)}`;
export const usdText = (n: number) => priceText(n, "USD");

/** The printable A4 quotation, shared by the cost sheet quotation and the manual one. */
export function QuotationDocument({
  date,
  validUntil,
  validDays,
  term,
  port,
  currency = "USD",
  customer,
  children,
}: {
  date: Date;
  validUntil: Date;
  validDays: number;
  term: PriceTerm;
  /** Destination port, used for CNF and CIF. */
  port: string;
  currency?: string;
  customer: ReactNode;
  /** Table rows: No., Item, Size, Fabric, Price. */
  children: ReactNode;
}) {
  const place = term === "FOB" ? ORIGIN_PORT : port.trim() || "destination port";
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <article className="quotation mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white text-[#1f2937] shadow-sm">
        <header className="flex items-center justify-between bg-[#1F3A5F] px-[20mm] py-[9mm]">
          <Image src="/manza-logo-white.png" alt="Manza Textile Mills" width={180} height={54} unoptimized className="h-[54px] w-auto" />
          <div className="text-right text-white">
            <p className="text-[1.9rem] font-bold leading-none tracking-wide">QUOTATION</p>
            <p className="mt-2 text-[0.8rem]">Date: {longDate(date)}</p>
          </div>
        </header>

        <div className="flex-1 px-[20mm] py-[10mm]">
          <div className="mb-8 flex items-start justify-between gap-8">
            <div className="flex-1">
              <p className="mb-1.5 text-[0.9rem] font-bold text-[#1F3A5F]">Prepared for</p>
              {customer}
            </div>
            <div className="text-right">
              <p className="mb-1.5 text-[0.9rem] font-bold text-[#1F3A5F]">Valid until</p>
              <p className="py-1.5 text-[0.95rem]">{longDate(validUntil)}</p>
            </div>
          </div>

          <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.88rem]">
            <thead>
              <tr className="bg-[#1F3A5F] text-left font-bold text-white">
                <th className="px-3 py-2.5">No.</th>
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Size</th>
                <th className="px-3 py-2.5">Fabric</th>
                <th className="px-3 py-2.5 text-right">{term} price ({currency} / pc)</th>
              </tr>
            </thead>
            <tbody>
              {children}
            </tbody>
          </table>

          <div className="mt-10">
            <p className="mb-2 text-[0.9rem] font-bold text-[#1F3A5F]">Terms</p>
            <ol className="list-decimal space-y-1 pl-5 text-[0.78rem] text-[#6b7280]">
              <li>
                All prices are {term} {place}, in {currency}, per piece.
              </li>
              <li>Valid for {validDays} {validDays === 1 ? "day" : "days"} from the date above.</li>
              <li>Prices are based on the current fabric rate and may change before order confirmation.</li>
              <li>Order quantity, payment terms and delivery time are agreed at order confirmation.</li>
            </ol>
          </div>
        </div>

        <footer className="bg-[#1F3A5F] px-[10mm] py-[5mm] text-center text-[0.7rem] text-white">
          Manza Textile Mills | 67-Sadhar, 15 KM Jhang Road, Faisalabad | Manzadocs@gmail.com | +92-41-2518216
        </footer>
      </article>
    </div>
  );
}
