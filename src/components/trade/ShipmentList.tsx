"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Download, Paperclip } from "lucide-react";
import { AddOrEdit, useAuth } from "@/lib/auth";
import { dateLabel, inPeriod, periodFor, periodLabel, type Period } from "@/lib/ledgers";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  DIRECTIONS,
  STAGES,
  daysText,
  errorText,
  isExtended,
  karachiToday,
  loadParties,
  loadShipments,
  paymentInfo,
  stageLabel,
  type PaymentInfo,
  type PaymentState,
  type ShipmentRow,
  type TradeDirection,
  type TradeParty,
  type TradeStatus,
} from "@/lib/trade";
import { PeriodFilter } from "@/components/ledgers/LedgerUI";
import { Pager, SearchSelect, StatusPill, TABLE_SCROLL } from "@/components/inventory/InventoryUI";
import { PaymentDialog } from "@/components/trade/PaymentDialog";
import { ExtendedBadge, PaymentBadge, StageBadge, money } from "@/components/trade/TradeUI";
import { Button, ButtonLink, Card, EmptyState, ErrorNote, PageHeader, Spinner, SuccessNote, cn } from "@/components/ui";

const PAGE_SIZE = 100;

const PAYMENT_STATES: { value: PaymentState; label: string }[] = [
  { value: "unpaid", label: "Unpaid" },
  { value: "partial", label: "Partial" },
  { value: "paid", label: "Paid" },
  { value: "overdue", label: "Overdue" },
];

interface Filters {
  period: Period;
  stage: string;
  payment: PaymentState | "all";
  partyId: string;
  status: TradeStatus | "all";
  page: number;
}

const paymentText = (p: PaymentInfo) =>
  p.state === "overdue" ? `Overdue ${daysText(-(p.daysLeft ?? 0))}` : (PAYMENT_STATES.find((x) => x.value === p.state)?.label ?? "");

/** The Exports and Imports lists. */
export function ShipmentList({ direction }: { direction: TradeDirection }) {
  const info = DIRECTIONS[direction];
  const canAdd = useAuth().can("trade", "add");
  const [shipments, setShipments] = useState<ShipmentRow[] | null>(null);
  const [parties, setParties] = useState<TradeParty[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The shipment a payment is recorded for. */
  const [paying, setPaying] = useState<ShipmentRow | null>(null);
  const [searchText, setSearchText] = useState("");
  const [filters, setFilters] = useState<Filters>(() => ({
    period: periodFor("all"),
    stage: "all",
    payment: "all",
    partyId: "",
    status: "all",
    page: 0,
  }));

  /** Any filter change goes back to the first page. */
  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, page: 0, ...patch }));

  useEffect(() => {
    void (async () => {
      try {
        const [rows, list] = await Promise.all([loadShipments(), loadParties()]);
        setShipments(rows);
        setParties(list);
      } catch (e) {
        setError(errorText(e, "Could not load the shipments"));
      }
    })();
  }, []);

  async function onPaid(message: string, problem: string | null) {
    setError(problem);
    setNotice(problem ? null : message);
    try {
      setShipments(await loadShipments());
    } catch (e) {
      setError(errorText(e, "The payment was saved, but the list could not be loaded again"));
    }
    setPaying(null);
  }

  const mine = useMemo(() => {
    const today = karachiToday();
    return (shipments ?? []).filter((s) => s.direction === direction).map((s) => ({ s, pay: paymentInfo(s, today) }));
  }, [shipments, direction]);

  const partyOptions = useMemo(() => {
    const used = new Set(mine.map(({ s }) => s.party_id));
    return [{ id: "", label: "All parties" }, ...parties.filter((p) => used.has(p.id)).map((p) => ({ id: p.id, label: p.name }))];
  }, [parties, mine]);

  const rows = useMemo(() => {
    const text = searchText.trim().toLowerCase();
    const { period } = filters;
    return mine.filter(
      ({ s, pay }) =>
        ((!period.from && !period.to) || (!!s.shipment_date && inPeriod(s.shipment_date, period))) &&
        (filters.stage === "all" || s.stage === filters.stage) &&
        (filters.payment === "all" || pay.state === filters.payment) &&
        (!filters.partyId || s.party_id === filters.partyId) &&
        (filters.status === "all" || s.status === filters.status) &&
        (!text || [s.shipment_no, s.invoice_no, s.gd_no, s.bl_no, s.container_no, s.po_no].some((x) => x?.toLowerCase().includes(text))),
    );
  }, [mine, filters, searchText]);
  const shown = rows.slice(filters.page * PAGE_SIZE, (filters.page + 1) * PAGE_SIZE);

  function exportExcel() {
    downloadReportExcel(info.list, [
      {
        name: info.list,
        subtitles: [info.list, periodLabel(filters.period)],
        tables: [
          {
            headers: [
              "Invoice no", "Shipment date", "Party", "Currency", "Amount", "Paid", "Balance",
              "Due date", "Payment", "Stage", "GD no", "Status", "By",
            ],
            numeric: [false, false, false, false, true, true, true, false, false, false, false, false, false],
            widths: [18, 14, 30, 10, 16, 16, 16, 14, 18, 14, 20, 10, 28],
            rows: rows.map(({ s, pay }) => ({
              cells: [
                s.shipment_no,
                s.shipment_date ? dateLabel(s.shipment_date) : "",
                s.party_name,
                s.currency,
                s.invoice_amount,
                s.amount_paid,
                pay.balance,
                s.due_date ? dateLabel(s.due_date) : "",
                paymentText(pay),
                stageLabel(s.stage),
                s.gd_no,
                s.status === "void" ? "Void" : "Posted",
                s.created_by_email,
              ],
              kind: s.status === "void" ? ("void" as const) : ("normal" as const),
            })),
          },
        ],
      },
    ]);
  }

  const th = "whitespace-nowrap px-4 py-3 font-medium";
  const td = "whitespace-nowrap px-4 py-3";
  const payButton = ({ s, pay }: { s: ShipmentRow; pay: PaymentInfo }, className: string) =>
    canAdd && s.status === "posted" && pay.balance > 0 ? (
      <Button
        className={cn("px-3 py-1 text-[0.84rem]", className)}
        onClick={() => {
          setNotice(null);
          setPaying(s);
        }}
      >
        Record payment
      </Button>
    ) : null;
  return (
    <div>
      <PageHeader title={info.list} description={`${info.label} shipments, newest first.`}>
        <Button disabled={rows.length === 0} onClick={exportExcel}>
          <Download size={16} /> Excel
        </Button>
        <AddOrEdit>
          <ButtonLink href={`/trade/shipments/new?type=${direction}`} variant="primary">
            New {info.label}
          </ButtonLink>
        </AddOrEdit>
      </PageHeader>
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      <Card className="mb-5 p-5">
        <div className="flex flex-col gap-4">
          <PeriodFilter period={filters.period} onChange={(period) => set({ period })} allowAll />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <select className="field" value={filters.stage} onChange={(e) => set({ stage: e.target.value })} aria-label="Stage">
              <option value="all">All stages</option>
              {STAGES[direction].map((s) => (
                <option key={s} value={s}>
                  {stageLabel(s)}
                </option>
              ))}
            </select>
            <select
              className="field"
              value={filters.payment}
              onChange={(e) => set({ payment: e.target.value as Filters["payment"] })}
              aria-label="Payment status"
            >
              <option value="all">All payments</option>
              {PAYMENT_STATES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            <SearchSelect options={partyOptions} value={filters.partyId} onChange={(partyId) => set({ partyId })} label="Party" />
            <select className="field" value={filters.status} onChange={(e) => set({ status: e.target.value as Filters["status"] })} aria-label="Status">
              <option value="all">All</option>
              <option value="posted">Posted</option>
              <option value="void">Void</option>
            </select>
            <input
              className="field"
              placeholder="Search numbers"
              title="Invoice, GD, BL, container or PO number"
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                set({});
              }}
              aria-label="Search invoice, GD, BL, container or PO number"
            />
          </div>
        </div>
      </Card>

      {!shipments ? (
        error ? null : <Spinner label="Loading shipments…" />
      ) : rows.length === 0 ? (
        <EmptyState
          title={mine.length > 0 ? "No shipments match these filters" : `No ${info.list.toLowerCase()} yet`}
          description={mine.length > 0 ? undefined : `Each new ${info.label.toLowerCase()} will be listed here.`}
        />
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {shown.map(({ s, pay }) => (
              <div
                key={s.id}
                className={cn("rounded-2xl border border-hairline bg-surface p-4 text-[0.88rem]", s.status === "void" && "opacity-60")}
              >
                <Link href={`/trade/shipments/${s.id}`} className="block">
                  <span className="mb-1 flex items-center justify-between gap-3">
                    <span className="text-[1rem] font-semibold text-ink">{s.shipment_no}</span>
                    {s.status === "void" ? <StatusPill status="void" /> : <PaymentBadge info={pay} />}
                  </span>
                  <span className="block text-ink">{s.party_name || "-"}</span>
                  <span className="block text-ink">
                    {money(s.currency, s.invoice_amount)}, balance {money(s.currency, pay.balance)}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-ink-soft">
                    <StageBadge stage={s.stage} />
                    <FileCount n={s.trade_files.length} />
                    {s.due_date ? `Due ${dateLabel(s.due_date)}` : null}
                    {isExtended(s) ? <ExtendedBadge /> : null}
                  </span>
                </Link>
                {payButton({ s, pay }, "mt-3")}
              </div>
            ))}
          </div>
          <Card className="hidden overflow-hidden md:block">
            <div className={TABLE_SCROLL}>
              <table className="w-full text-left text-[0.88rem]">
                <thead>
                  <tr className="text-[0.78rem] text-ink-soft">
                    <th className={th}>Invoice no</th>
                    <th className={th}>Shipment date</th>
                    <th className={th}>Party</th>
                    <th className={cn(th, "text-right")}>Amount</th>
                    <th className={cn(th, "text-right")}>Paid</th>
                    <th className={cn(th, "text-right")}>Balance</th>
                    <th className={th}>Due date</th>
                    <th className={th}>Payment</th>
                    <th className={th}>Stage</th>
                    <th className={th}>GD no</th>
                    <th className={th}>By</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ s, pay }) => (
                    <tr key={s.id} className={cn("border-b border-hairline last:border-0", s.status === "void" && "bg-canvas opacity-60")}>
                      <td className={td}>
                        <Link href={`/trade/shipments/${s.id}`} className="font-medium text-ink hover:underline">
                          {s.shipment_no}
                        </Link>{" "}
                        <FileCount n={s.trade_files.length} />
                      </td>
                      <td className={cn(td, "text-ink-soft")}>{s.shipment_date ? dateLabel(s.shipment_date) : "-"}</td>
                      <td className="min-w-[10rem] px-4 py-3 text-ink">{s.party_name || "-"}</td>
                      <td className={cn(td, "text-right tabular-nums text-ink")}>{money(s.currency, s.invoice_amount)}</td>
                      <td className={cn(td, "text-right tabular-nums text-ink-soft")}>{money(s.currency, s.amount_paid)}</td>
                      <td className={cn(td, "text-right font-medium tabular-nums text-ink")}>{money(s.currency, pay.balance)}</td>
                      <td className={cn(td, "text-ink-soft")}>
                        {s.due_date ? dateLabel(s.due_date) : "-"} {isExtended(s) ? <ExtendedBadge /> : null}
                      </td>
                      <td className={td}>{s.status === "void" ? <StatusPill status="void" /> : <PaymentBadge info={pay} />}</td>
                      <td className={td}>
                        <StageBadge stage={s.stage} />
                      </td>
                      <td className={cn(td, "text-ink-soft")}>{s.gd_no || "-"}</td>
                      <td className={cn(td, "text-[0.82rem] text-ink-soft")}>{s.created_by_email || "-"}</td>
                      <td className={cn(td, "py-2 text-right")}>{payButton({ s, pay }, "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Pager page={filters.page} pageSize={PAGE_SIZE} count={rows.length} onChange={(page) => set({ page })} />
        </>
      )}
      {paying ? <PaymentDialog shipment={paying} onClose={() => setPaying(null)} onSaved={onPaid} /> : null}
    </div>
  );
}

/** The number of uploaded files. */
function FileCount({ n }: { n: number }) {
  if (n === 0) return null;
  return (
    <span
      className="ml-1 inline-flex items-center gap-0.5 rounded-full bg-canvas px-1.5 py-0.5 text-[0.74rem] text-ink-soft"
      title={`${n} ${n === 1 ? "file" : "files"}`}
    >
      <Paperclip size={12} /> {n}
    </span>
  );
}
