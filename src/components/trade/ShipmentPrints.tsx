import { Fragment, type ReactNode } from "react";
import Image from "next/image";
import { amountInWords } from "@/lib/amountInWords";
import { fmtAmt, num, round2 } from "@/lib/ledgers";
import { qtyText } from "@/lib/inventory";
import {
  COSTS,
  DIRECTIONS,
  commonUnit,
  daysText,
  landedCost,
  lineTotals,
  methodLabel,
  modeText,
  paymentInfo,
  paymentSplit,
  paymentTypeLabel,
  receivedLabel,
  stageLabel,
  type LoadedShipment,
  type Shipment,
  type ShipmentLine,
  type TradePayment,
} from "@/lib/trade";
import { longDate } from "@/components/QuotationDocument";

export type TradePrint = "invoice" | "packing" | "summary";

const dateText = (iso: string | null) => {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return longDate(new Date(y, m - 1, d));
};
const withDate = (text: string | null, date: string | null) => [text, text && date ? dateText(date) : null].filter(Boolean).join(", ");
/** Prices keep up to 4 decimals. */
const priceText = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/* ---------- Pages ---------- */

const MAX_LINES = 14;
/** Millimetres between the table header and the footer, without the blocks above the table. */
const PAGE_SPACE = 222;
const TEXT_LINE = 4.6;

/** How many printed lines a text takes, at about `width` characters each. */
const textLines = (text: string | null | undefined, width: number) =>
  (text ?? "").split("\n").reduce((n, part) => n + Math.max(1, Math.ceil(part.length / width)), 0);

/**
 * Splits the lines over pages: at most 14 each, fewer when long descriptions take more room.
 * `top` is the height of the blocks above the table on the first page, `bottom` of those after it on the last.
 */
function paginate(lines: ShipmentLine[], width: number, top: number, bottom: number): ShipmentLine[][] {
  const height = (l: ShipmentLine) => 2.6 + TEXT_LINE * textLines(l.description, width);
  const pages: ShipmentLine[][] = [[]];
  let left = PAGE_SPACE - top;
  for (const l of lines) {
    const page = pages[pages.length - 1];
    if (page.length > 0 && (page.length >= MAX_LINES || height(l) > left)) {
      pages.push([]);
      left = PAGE_SPACE;
    }
    pages[pages.length - 1].push(l);
    left -= height(l);
  }
  // The totals need room too: take the last line along to a new page, so they never stand alone.
  const last = pages[pages.length - 1];
  if (bottom > left && last.length > 1) pages.push([last.pop()!]);
  return pages;
}

/* ---------- Building blocks, in the style of the inventory documents ---------- */

/** One A4 page. It uses the named print page of the inventory documents. */
function Sheet({ title, shipment, page, pages, children }: { title: string; shipment: Shipment; page: number; pages: number; children: ReactNode }) {
  return (
    <article className="inventory-doc mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white text-[#1f2937] shadow-sm">
      <header className="flex items-center justify-between bg-[#1F3A5F] px-[16mm] py-[7mm] text-white">
        <div>
          <Image src="/manza-logo-white.png" alt="Manza Textile Mills" width={180} height={54} loading="eager" unoptimized className="h-[54px] w-auto" />
          <p className="mt-2 text-[0.72rem]">Manza Textile Mills, 67-Sadhar, 15 KM Jhang Road, Faisalabad</p>
        </div>
        <div className="text-right">
          <p className="text-[1.35rem] font-bold leading-tight tracking-wide">{title}</p>
          <p className="mt-1.5 text-[0.85rem]">{shipment.shipment_no}</p>
          {pages > 1 ? (
            <p className="text-[0.75rem]">
              Page {page} of {pages}
            </p>
          ) : null}
        </div>
      </header>
      <div className="flex flex-1 flex-col px-[16mm] py-[6mm] leading-[1.35]">
        {shipment.status === "void" ? (
          <p className="mb-3 border-2 border-[#b91c1c] px-3 py-1 text-center text-[0.85rem] font-bold text-[#b91c1c]">
            VOID{shipment.void_reason ? `: ${shipment.void_reason}` : ""}
          </p>
        ) : null}
        {children}
      </div>
      <footer className="bg-[#1F3A5F] px-[10mm] py-[4mm] text-center text-[0.7rem] text-white">
        Manza Textile Mills | 67-Sadhar, 15 KM Jhang Road, Faisalabad | Manzadocs@gmail.com | +92-41-2518216
      </footer>
    </article>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <p className="mb-1 text-[0.8rem] font-bold text-[#1F3A5F]">{children}</p>;

function Pairs({ items }: { items: { label: string; value: string | null }[] }) {
  return (
    <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1 text-[0.74rem]">
      {items.map((x) => (
        <div key={x.label} className="flex gap-2">
          <dt className="w-[32mm] shrink-0 font-bold text-[#1F3A5F]">{x.label}</dt>
          <dd className="min-w-0 whitespace-pre-line break-words">{x.value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The party as it is now, or only its saved name when it cannot be read. */
function consigneeLines(s: Shipment): string[] {
  const p = s.trade_parties;
  return [p?.address, [p?.city, p?.country ?? s.country].filter(Boolean).join(", "), p?.tax_id ? `Tax ID: ${p.tax_id}` : null].filter(
    (x): x is string => !!x,
  );
}

function PartyBlocks({ shipment }: { shipment: Shipment }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-6 text-[0.76rem]">
      <div className="border border-[#1F3A5F] p-2.5">
        <Heading>Exporter</Heading>
        <p className="font-bold">Manza Textile Mills</p>
        <p>67-Sadhar, 15 KM Jhang Road, Faisalabad</p>
        <p>Manzadocs@gmail.com</p>
        <p>+92-41-2518216</p>
      </div>
      <div className="border border-[#1F3A5F] p-2.5">
        <Heading>Consignee</Heading>
        <p className="font-bold">{shipment.party_name ?? shipment.trade_parties?.name ?? "-"}</p>
        {consigneeLines(shipment).map((t) => (
          <p key={t} className="whitespace-pre-line break-words">
            {t}
          </p>
        ))}
      </div>
    </div>
  );
}

const partyBlocksHeight = (s: Shipment) => 14 + TEXT_LINE * Math.max(4, 1 + consigneeLines(s).reduce((n, t) => n + textLines(t, 42), 0));
/** Pairs are laid out two in a row, so a row is as high as its longer value. */
function pairsHeight(items: { value: string | null }[]): number {
  let h = 6;
  for (let i = 0; i < items.length; i += 2) h += 1.5 + TEXT_LINE * Math.max(...items.slice(i, i + 2).map((x) => textLines(x.value, 28)));
  return h;
}

const signatureHeight = 34;
const Signature = () => (
  <div className="mt-auto flex justify-end pt-6">
    <div className="flex h-[24mm] w-[60mm] flex-col items-center justify-end border border-[#1F3A5F] pb-1.5 text-[0.78rem] font-bold text-[#1F3A5F]">
      Authorized signature
    </div>
  </div>
);

interface Column {
  label: string;
  right?: boolean;
  cell: (l: ShipmentLine, no: number) => ReactNode;
  total?: ReactNode;
}

function LinesTable({ columns, lines, first, last }: { columns: Column[]; lines: ShipmentLine[]; first: number; last: boolean }) {
  return (
    <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.74rem]">
      <thead>
        <tr className="bg-[#1F3A5F] text-left font-bold text-white">
          {columns.map((c) => (
            <th key={c.label} className={c.right ? "px-2 py-1.5 text-right" : "px-2 py-1.5"}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={l.id} className={i % 2 === 1 ? "bg-[#EEF2F8] align-top" : "bg-white align-top"}>
            {columns.map((c) => (
              <td key={c.label} className={c.right ? "whitespace-nowrap px-2 py-1 text-right tabular-nums" : "break-words px-2 py-1"}>
                {c.cell(l, first + i)}
              </td>
            ))}
          </tr>
        ))}
        {last ? (
          <tr className="border-t-2 border-[#1F3A5F] font-bold text-[#1F3A5F]">
            {columns.map((c) => (
              <td key={c.label} className={c.right ? "whitespace-nowrap px-2 py-1.5 text-right tabular-nums" : "px-2 py-1.5"}>
                {c.total}
              </td>
            ))}
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}

/** The number of lines on the pages before this one. */
const linesBefore = (pages: ShipmentLine[][], p: number) => pages.slice(0, p).reduce((n, x) => n + x.length, 0);

/* ---------- Commercial invoice ---------- */

function CommercialInvoice({ shipment: s, lines }: LoadedShipment) {
  const totals = lineTotals(lines);
  const unit = commonUnit(lines);
  const details = [
    { label: "Invoice no", value: s.shipment_no },
    { label: "Invoice date", value: dateText(s.invoice_date) },
    { label: "PO no", value: s.po_no },
    { label: "LC no", value: s.lc_no },
    { label: "Port of loading", value: s.port_of_loading },
    { label: "Port of discharge", value: s.port_of_discharge },
    { label: "Vessel", value: s.vessel },
    { label: "BL no and date", value: withDate(s.bl_no, s.bl_date) },
    { label: "Container no", value: s.container_no },
    { label: "Incoterm", value: s.incoterm },
    { label: "Country of origin", value: "Pakistan" },
    { label: "Payment terms", value: s.payment_terms },
    { label: "GD no", value: s.gd_no },
  ];
  const columns: Column[] = [
    { label: "No", cell: (_, no) => no },
    { label: "Description", cell: (l) => l.description, total: "Total" },
    { label: "HS code", cell: (l) => l.hs_code || "-" },
    { label: "Quantity", right: true, cell: (l) => qtyText(num(l.quantity)), total: unit ? qtyText(totals.quantity) : null },
    { label: "Unit", cell: (l) => l.unit, total: unit },
    { label: `Unit price (${s.currency})`, right: true, cell: (l) => priceText(num(l.unit_price)) },
    { label: `Amount (${s.currency})`, right: true, cell: (l) => fmtAmt(num(l.amount)), total: fmtAmt(totals.amount) },
  ];
  const words = amountInWords(totals.amount, s.currency);
  const bottom = 9 + 12 + TEXT_LINE * textLines(words, 85) + (s.bank_details ? 9 + TEXT_LINE * textLines(s.bank_details, 95) : 0) + 9 + signatureHeight;
  const pages = paginate(lines, 34, partyBlocksHeight(s) + pairsHeight(details), bottom);
  return (
    <>
      {pages.map((page, p) => {
        const last = p === pages.length - 1;
        return (
          <Sheet key={p} title="COMMERCIAL INVOICE" shipment={s} page={p + 1} pages={pages.length}>
            {p === 0 ? (
              <>
                <PartyBlocks shipment={s} />
                <Pairs items={details} />
              </>
            ) : null}
            <LinesTable columns={columns} lines={page} first={linesBefore(pages, p) + 1} last={last} />
            {last ? (
              <>
                <div className="mt-3 text-[0.76rem]">
                  <Heading>Amount in words</Heading>
                  <p>{words}</p>
                </div>
                {s.bank_details ? (
                  <div className="mt-3 text-[0.74rem]">
                    <Heading>Bank details</Heading>
                    <p className="whitespace-pre-line break-words">{s.bank_details}</p>
                  </div>
                ) : null}
                <p className="mt-3 text-[0.74rem]">We declare that the particulars stated are true and correct.</p>
                <Signature />
              </>
            ) : null}
          </Sheet>
        );
      })}
    </>
  );
}

/* ---------- Packing list ---------- */

function PackingList({ shipment: s, lines }: LoadedShipment) {
  const totals = lineTotals(lines);
  const unit = commonUnit(lines);
  const details = [
    { label: "Invoice no", value: s.shipment_no },
    { label: "Invoice date", value: dateText(s.invoice_date) },
    { label: "Shipping marks", value: s.marks },
  ];
  const number = (key: "cartons" | "quantity" | "net_weight" | "gross_weight" | "cbm") => (l: ShipmentLine) => qtyText(num(l[key]));
  const columns: Column[] = [
    { label: "No", cell: (_, no) => no },
    { label: "Description", cell: (l) => l.description, total: "Total" },
    { label: "Cartons", right: true, cell: number("cartons"), total: qtyText(totals.cartons) },
    { label: "Quantity", right: true, cell: number("quantity"), total: unit ? qtyText(totals.quantity) : null },
    { label: "Unit", cell: (l) => l.unit, total: unit },
    { label: "Net weight (kg)", right: true, cell: number("net_weight"), total: qtyText(totals.net_weight) },
    { label: "Gross weight (kg)", right: true, cell: number("gross_weight"), total: qtyText(totals.gross_weight) },
    { label: "CBM", right: true, cell: number("cbm"), total: qtyText(totals.cbm) },
  ];
  const pages = paginate(lines, 34, partyBlocksHeight(s) + pairsHeight(details), 9 + signatureHeight);
  return (
    <>
      {pages.map((page, p) => (
        <Sheet key={p} title="PACKING LIST" shipment={s} page={p + 1} pages={pages.length}>
          {p === 0 ? (
            <>
              <PartyBlocks shipment={s} />
              <Pairs items={details} />
            </>
          ) : null}
          <LinesTable columns={columns} lines={page} first={linesBefore(pages, p) + 1} last={p === pages.length - 1} />
          {p === pages.length - 1 ? <Signature /> : null}
        </Sheet>
      ))}
    </>
  );
}

/* ---------- Shipment summary ---------- */

const paymentsHeight = (rows: TradePayment[]) =>
  38 + rows.reduce((h, p) => h + 2.6 + TEXT_LINE * Math.max(textLines(p.reference, 20), textLines(p.note, 30)), 0);

/** The posted payments and adjustments. The totals of `all` follow when it is given. */
function PaymentsBlock({ shipment: s, rows, all }: { shipment: Shipment; rows: TradePayment[]; all: TradePayment[] | null }) {
  const split = all ? paymentSplit(all) : null;
  const totals = split
    ? [
        { label: `Total ${receivedLabel(s.direction).toLowerCase()}`, amount: split.received },
        { label: "Total adjustments", amount: split.adjustments },
        { label: "Balance", amount: paymentInfo(s).balance },
      ]
    : [];
  const cell = "px-2 py-1";
  return (
    <div className="mt-4">
      <Heading>Payments</Heading>
      <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.74rem]">
        <thead>
          <tr className="bg-[#1F3A5F] text-left font-bold text-white">
            {["Date", "Type", "Method", "Reference", "Note"].map((h) => (
              <th key={h} className="px-2 py-1.5">
                {h}
              </th>
            ))}
            <th className="px-2 py-1.5 text-right">Amount ({s.currency})</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p, i) => (
            <tr key={p.id} className={i % 2 === 1 ? "bg-[#EEF2F8] align-top" : "bg-white align-top"}>
              <td className={`${cell} whitespace-nowrap`}>{dateText(p.payment_date)}</td>
              <td className={cell}>{paymentTypeLabel(p.entry_type)}</td>
              <td className={`${cell} whitespace-nowrap`}>{methodLabel(p.method) || "-"}</td>
              <td className={`${cell} break-words`}>{p.reference || "-"}</td>
              <td className={`${cell} break-words`}>{p.note || "-"}</td>
              <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>{fmtAmt(num(p.amount))}</td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td className={cell} colSpan={6}>
                No payments recorded.
              </td>
            </tr>
          ) : null}
          {totals.map((t, i) => (
            <tr key={t.label} className={`font-bold text-[#1F3A5F] ${i === 0 ? "border-t-2 border-[#1F3A5F]" : ""}`}>
              <td className={cell} colSpan={5}>
                {t.label}
              </td>
              <td className={`${cell} whitespace-nowrap text-right tabular-nums`}>{fmtAmt(t.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ShipmentSummary({ shipment: s, lines, payments }: LoadedShipment) {
  const pay = paymentInfo(s);
  const totals = lineTotals(lines);
  const unit = commonUnit(lines);
  const landed = landedCost(s);
  const quantity = unit ? `${qtyText(totals.quantity)} ${unit}` : lines.length > 0 ? "Mixed units" : null;
  const amount = (n: number) => `${s.currency} ${fmtAmt(n)}`;
  const status =
    pay.state === "overdue" ? `Overdue by ${daysText(-(pay.daysLeft ?? 0))}` : pay.state ? pay.state.charAt(0).toUpperCase() + pay.state.slice(1) : "Void";
  const costRows = [
    { label: `Invoice amount (${amount(s.invoice_amount)} at ${num(s.exchange_rate)})`, value: fmtAmt(landed.goods) },
    ...COSTS.map((c) => ({ label: c.label, value: fmtAmt(num(s[c.key])) })),
  ];
  const blocks = [
    {
      title: "Shipment",
      items: [
        { label: "Type", value: DIRECTIONS[s.direction].label },
        { label: "Stage", value: stageLabel(s.stage) },
        { label: DIRECTIONS[s.direction].partyLabel, value: s.party_name },
        { label: "Country", value: s.country },
        { label: "PO no", value: s.po_no },
        { label: "Incoterm", value: s.incoterm },
        { label: "Transport mode", value: modeText(s.transport_mode) },
        { label: "Shipment date", value: dateText(s.shipment_date) },
        { label: "Port of loading", value: s.port_of_loading },
        { label: "ETA", value: dateText(s.eta_date) },
        { label: "Port of discharge", value: s.port_of_discharge },
        { label: s.direction === "export" ? "Delivery date" : "Arrival date", value: dateText(s.delivery_date) },
      ],
    },
    {
      title: "Documents",
      items: [
        { label: "Invoice no and date", value: withDate(s.shipment_no, s.invoice_date) },
        { label: "BL no and date", value: withDate(s.bl_no, s.bl_date) },
        { label: "GD no and date", value: withDate(s.gd_no, s.gd_date) },
        { label: "LC no", value: s.lc_no },
        { label: "Vessel", value: s.vessel },
        { label: "Container no", value: s.container_no },
        { label: "Seal no", value: s.seal_no },
        { label: "Shipping marks", value: s.marks },
      ],
    },
    {
      title: "Goods",
      items: [
        { label: "Lines", value: String(lines.length) },
        { label: "Quantity", value: quantity },
        { label: "Cartons", value: qtyText(totals.cartons) },
        { label: "CBM", value: qtyText(totals.cbm) },
        { label: "Net weight (kg)", value: qtyText(totals.net_weight) },
        { label: "Gross weight (kg)", value: qtyText(totals.gross_weight) },
      ],
    },
    {
      title: "Payment",
      items: [
        { label: "Invoice amount", value: amount(s.invoice_amount) },
        { label: "Payment terms", value: s.payment_terms },
        { label: "Paid", value: amount(s.amount_paid) },
        { label: "Due date", value: dateText(s.due_date) },
        { label: "Balance", value: amount(pay.balance) },
        { label: "Payment status", value: status },
        { label: "Exchange rate", value: `${num(s.exchange_rate)} PKR` },
      ],
    },
  ];
  // The payments go on pages of their own when they do not fit below the rest.
  const posted = payments.filter((p) => p.status === "posted").reverse();
  const used =
    blocks.reduce((h, b) => h + 5 + pairsHeight(b.items), 0) +
    (s.direction === "import" ? 9 + 6.5 * (costRows.length + 2) : 0) +
    (s.remarks ? 9 + TEXT_LINE * textLines(s.remarks, 95) : 0);
  const fits = posted.length === 0 || used + paymentsHeight(posted) <= PAGE_SPACE;
  const ownPages: TradePayment[][] = [];
  if (!fits) for (let n = 0; n < posted.length; n += 20) ownPages.push(posted.slice(n, n + 20));
  const pages = 1 + ownPages.length;
  return (
    <>
      <Sheet title="SHIPMENT SUMMARY" shipment={s} page={1} pages={pages}>
        {blocks.map((b) => (
          <Fragment key={b.title}>
            <Heading>{b.title}</Heading>
            <Pairs items={b.items} />
          </Fragment>
        ))}
        {s.direction === "import" ? (
          <>
            <Heading>Landed cost (PKR)</Heading>
            <table className="w-full border-collapse border-b-2 border-[#1F3A5F] text-[0.76rem]">
              <tbody>
                {costRows.map((r, i) => (
                  <tr key={r.label} className={i % 2 === 1 ? "bg-[#EEF2F8]" : "bg-white"}>
                    <td className="px-2 py-1">{r.label}</td>
                    <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{r.value}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-[#1F3A5F] font-bold text-[#1F3A5F]">
                  <td className="px-2 py-1.5">Total landed cost</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{fmtAmt(landed.total)}</td>
                </tr>
                <tr className="font-bold text-[#1F3A5F]">
                  <td className="px-2 py-1.5">Average landed cost per {unit ?? "unit"}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">
                    {unit && totals.quantity > 0 ? fmtAmt(round2(landed.total / totals.quantity)) : "Mixed units"}
                  </td>
                </tr>
              </tbody>
            </table>
          </>
        ) : null}
        {s.remarks ? (
          <div className="mt-4 text-[0.76rem]">
            <Heading>Remarks</Heading>
            <p className="whitespace-pre-line break-words">{s.remarks}</p>
          </div>
        ) : null}
        {fits ? <PaymentsBlock shipment={s} rows={posted} all={posted} /> : null}
      </Sheet>
      {ownPages.map((rows, p) => (
        <Sheet key={p} title="SHIPMENT SUMMARY" shipment={s} page={p + 2} pages={pages}>
          <PaymentsBlock shipment={s} rows={rows} all={p === ownPages.length - 1 ? posted : null} />
        </Sheet>
      ))}
    </>
  );
}

export function ShipmentPrint({ print, data }: { print: TradePrint; data: LoadedShipment }) {
  const Document = { invoice: CommercialInvoice, packing: PackingList, summary: ShipmentSummary }[print];
  return (
    <div className="print:space-y-0 print:overflow-visible">
      <Document {...data} />
    </div>
  );
}
