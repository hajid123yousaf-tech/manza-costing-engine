"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth, type Level, type ModuleKey } from "@/lib/auth";
import { cached, rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import {
  EMPLOYEE_COLUMNS,
  currentMonthInput,
  currentSalaryLine,
  monthInputToPeriod,
  monthLabel,
  type EditableSalaryFields,
  type EmployeeRow,
} from "@/lib/attendanceSalary";
import { formatDate, formatMoney, serial } from "@/lib/format";
import {
  DOC_KINDS,
  DOC_KIND_LIST,
  docModule,
  isLow,
  kindOf,
  loadGateCounts,
  loadRecentDocuments,
  loadStockItems,
  qtyText,
  type DocType,
  type RecentDocument,
  type StockItem,
} from "@/lib/inventory";
import {
  dateLabel,
  fmtAmt,
  fmtBal,
  isSupplierType,
  ledgerSummary,
  makeLookups,
  modeLabel,
  num,
  payablesAgeingTable,
  supplierAgeing,
  todayIso,
  voucherTypeMeta,
  type LedgerVoucher,
  type Lookups,
} from "@/lib/ledgers";
import { fetchAllPages, fetchLedgerData, type LedgerData } from "@/lib/ledgersData";
import { ORDER_STATUSES, isOpenOrder, type Order } from "@/lib/orders";
import { balancesOf, invoicedOf, loadShipments, overdueRows, overdueText, tradeSummary, type OverdueRow, type ShipmentRow, type Sums } from "@/lib/trade";
import type { AttendanceRecord, CostSheet } from "@/lib/types";
import { StatusPill } from "@/components/inventory/InventoryUI";
import { ButtonLink, Card, PageHeader, Pill, SectionHeading, SerialBadge, StatusBadge, cn } from "@/components/ui";

/* ---------- Data ---------- */

type OrderRow = Pick<Order, "id" | "order_no" | "customer_name" | "delivery_date" | "status">;
type SheetRow = Pick<CostSheet, "id" | "serial_number" | "title" | "status" | "updated_at">;

interface HomeData {
  ledgers: LedgerData;
  stock: StockItem[];
  monthDocuments: Awaited<ReturnType<typeof loadGateCounts>>;
  recentDocuments: RecentDocument[];
  trade: ShipmentRow[];
  orders: OrderRow[];
  sheets: { count: number; recent: SheetRow[] };
  attendance: { marked: number; present: number; absent: number };
  /** null when this month's salary is not generated yet. */
  salary: number | null;
}

/** Missing while loading. */
type Loaded<T> = { value: T } | { failed: true };
type HomeState = { [K in keyof HomeData]?: Loaded<HomeData[K]> };

const valueOf = <T,>(x: Loaded<T> | undefined): T | undefined => (x && "value" in x ? x.value : undefined);

/* Orders, cost sheets, attendance and salary are read fresh, as on their own pages: nothing clears a cache for them. */

const loadOrders = () => fetchAllPages<OrderRow>("orders", "id, order_no, customer_name, delivery_date, status", ["order_date", "id"]);

async function loadSheets(): Promise<HomeData["sheets"]> {
  const { data, count, error } = await supabase
    .from("cost_sheets")
    .select("id, serial_number, title, status, updated_at", { count: "exact" })
    .order("updated_at", { ascending: false })
    .limit(5);
  if (error) throw new Error(error.message);
  return { count: count ?? 0, recent: (data ?? []) as SheetRow[] };
}

async function loadAttendance(): Promise<HomeData["attendance"]> {
  const rows = await rowsOf<Pick<AttendanceRecord, "status">>(supabase.from("attendance_records").select("status").eq("date", todayIso()));
  const count = (status: AttendanceRecord["status"]) => rows.filter((r) => r.status === status).length;
  return { marked: rows.length, present: count("present"), absent: count("absent") };
}

/** The total of the "Final salary" column of this month's Salary page. */
async function loadSalary(): Promise<number | null> {
  const [employees, lines] = await Promise.all([
    cached("employees:pay", () => rowsOf<EmployeeRow>(supabase.from("employees").select(EMPLOYEE_COLUMNS))),
    rowsOf<EditableSalaryFields & { employee_id: string }>(
      supabase
        .from("salary_lines")
        .select(
          "employee_id, base_pay, per_day_rate, deduction_days, overtime_amount, mess_allowance, advance_repayment, short_time_deduction, salary_periods!inner(period_month)",
        )
        .eq("salary_periods.period_month", monthInputToPeriod(currentMonthInput())),
    ),
  ]);
  if (lines.length === 0) return null;
  const byId = new Map(employees.map((e) => [e.id, e]));
  return lines.reduce((sum, l) => {
    const employee = byId.get(l.employee_id);
    if (!employee) return sum;
    const line: EditableSalaryFields = {
      base_pay: Number(l.base_pay),
      per_day_rate: Number(l.per_day_rate),
      deduction_days: Number(l.deduction_days),
      overtime_amount: Number(l.overtime_amount),
      mess_allowance: Number(l.mess_allowance),
      advance_repayment: Number(l.advance_repayment),
      short_time_deduction: Number(l.short_time_deduction),
    };
    return sum + currentSalaryLine(line, employee).final_salary;
  }, 0);
}

/* ---------- Figures ---------- */

const AGE_BUCKETS = [
  { label: "0 to 30 days", color: "bg-mint-badge" },
  { label: "31 to 60 days", color: "bg-lavender-badge" },
  { label: "61 to 90 days", color: "bg-peach-badge" },
  { label: "Over 90 days", color: "bg-danger-ink" },
];

function ledgerFigures(data: LedgerData) {
  const L = makeLookups(data.suppliers, data.banks, data.categories, data.rates);
  const ageing = data.suppliers.map((s) => supplierAgeing(s, data.vouchers, L)).filter((r) => r.total > 0 || r.advance > 0);
  // The grand total row of the Ageing page: name, currency, total payable, then the four buckets.
  const totals = payablesAgeingTable(ageing).rows.at(-1)?.cells ?? [];
  return {
    L,
    ...ledgerSummary(data, L),
    ageTotal: num(totals[2]),
    ageBuckets: AGE_BUCKETS.map((b, i) => ({ ...b, amount: num(totals[3 + i]) })),
    overdueSuppliers: ageing.filter((r) => r.b90 > 0).length,
    /** Supplier vouchers that lack their supplier or their date. */
    incomplete: data.vouchers.filter((v) => v.status === "posted" && isSupplierType(v.voucher_type) && (!v.supplier_id || !v.voucher_date)).length,
    recent: data.vouchers
      .filter((v) => v.status === "posted")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 8),
  };
}

function partyOf(v: LedgerVoucher, data: LedgerData, L: Lookups): string {
  if (v.supplier_id) return L.supplier.get(v.supplier_id)?.name ?? "-";
  if (v.employee_id) return data.employees.find((e) => e.id === v.employee_id)?.name ?? "-";
  if (v.voucher_type === "expense") return (v.expense_category_id && L.category.get(v.expense_category_id)?.name) || "-";
  if (v.voucher_type === "transfer" && v.payment_mode && v.to_mode)
    return `${modeLabel(L, v.payment_mode, v.bank_account_id)} to ${modeLabel(L, v.to_mode, v.to_bank_account_id)}`;
  return v.description || "-";
}

/** One amount per currency, each on its own line. */
const sumsText = (sums: Sums) => sums.map((x) => `${x.currency} ${fmtAmt(x.amount)}`).join("\n") || "0.00";

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/* ---------- Page ---------- */

export default function HomePage() {
  const { session, role, can } = useAuth();
  const [home, setHome] = useState<HomeState>({});

  const sees = {
    ledgers: can("ledgers", "view"),
    stock: can("inventory", "view"),
    gate: can("inventory_gatepass", "view"),
    utilization: can("inventory_utilization", "view"),
    trade: can("trade", "view"),
    orders: can("orders", "view"),
    costing: can("costing", "view"),
    attendance: can("attendance", "view"),
    salary: can("salary", "view"),
  };
  const seesDocuments = sees.gate || sees.utilization;

  useEffect(() => {
    let current = true;
    /** Each part keeps its own result, so one failure leaves the others alone. */
    const run = async <K extends keyof HomeData>(allowed: boolean, key: K, load: () => Promise<HomeData[K]>) => {
      if (!allowed) return;
      let result: Loaded<HomeData[K]>;
      try {
        result = { value: await load() };
      } catch {
        result = { failed: true };
      }
      if (current) setHome((h) => ({ ...h, [key]: result }));
    };
    const documentTypes = (["gatepass", "utilization"] satisfies DocType[]).filter((t) => can(docModule(t), "view"));
    void Promise.all([
      run(can("ledgers", "view"), "ledgers", fetchLedgerData),
      run(can("inventory", "view"), "stock", () => loadStockItems()),
      run(can("inventory", "view") && documentTypes.length > 0, "monthDocuments", loadGateCounts),
      run(documentTypes.length > 0, "recentDocuments", () => loadRecentDocuments(documentTypes)),
      run(can("trade", "view"), "trade", loadShipments),
      run(can("orders", "view"), "orders", loadOrders),
      run(can("costing", "view"), "sheets", loadSheets),
      run(can("attendance", "view"), "attendance", loadAttendance),
      run(can("salary", "view"), "salary", loadSalary),
    ]);
    return () => {
      current = false;
    };
  }, [can]);

  const ledgerData = valueOf(home.ledgers);
  const ledgers = useMemo(() => (ledgerData ? { data: ledgerData, ...ledgerFigures(ledgerData) } : undefined), [ledgerData]);
  /** The same result for a section that shows the worked out figures. */
  const ledgerState: Loaded<NonNullable<typeof ledgers>> | undefined = ledgers ? { value: ledgers } : home.ledgers && "failed" in home.ledgers ? home.ledgers : undefined;
  const lowStock = valueOf(home.stock)?.filter(isLow) ?? [];
  const shipments = valueOf(home.trade);
  const trade = useMemo(() => (shipments ? tradeSummary(shipments) : undefined), [shipments]);
  const today = todayIso();
  const lateOrders = valueOf(home.orders)?.filter((o) => isOpenOrder(o) && !!o.delivery_date && o.delivery_date < today) ?? [];

  const actions: { label: string; href: string; module: ModuleKey; level: Level }[] = [
    { label: "New voucher", href: "/ledgers/vouchers", module: "ledgers", level: "add" },
    ...DOC_KIND_LIST.map((k) => ({
      label: `New ${DOC_KINDS[k].label}`,
      href: `/inventory/documents/new?type=${k}`,
      module: docModule(DOC_KINDS[k].type),
      level: "add" as const,
    })),
    { label: "Stock In", href: "/inventory/entries/new?direction=in", module: "inventory", level: "add" },
    { label: "Stock Out", href: "/inventory/entries/new?direction=out", module: "inventory", level: "add" },
    { label: "New Export", href: "/trade/shipments/new?type=export", module: "trade", level: "add" },
    { label: "New Import", href: "/trade/shipments/new?type=import", module: "trade", level: "add" },
    { label: "New cost sheet", href: "/costing-hub/sheets/new", module: "costing", level: "edit" },
    { label: "Mark attendance", href: "/attendance-salary/attendance", module: "attendance", level: "edit" },
  ];
  const allowedActions = actions.filter((a) => can(a.module, a.level));

  const alerts: { count: number; text: string; href: string; overdue?: OverdueRow[] }[] = [
    { count: lowStock.length, text: plural(lowStock.length, "item is", "items are") + " low on stock", href: "/inventory" },
    {
      count: ledgers?.incomplete ?? 0,
      text: plural(ledgers?.incomplete ?? 0, "supplier voucher has", "supplier vouchers have") + " no supplier or no date",
      href: "/ledgers/vouchers",
    },
    {
      count: ledgers?.overdueSuppliers ?? 0,
      text: plural(ledgers?.overdueSuppliers ?? 0, "supplier has", "suppliers have") + " a balance over 90 days old",
      href: "/ledgers/ageing",
    },
    { count: lateOrders.length, text: plural(lateOrders.length, "order is", "orders are") + " past the delivery date and not delivered", href: "/orders" },
    {
      count: trade?.overdue.length ?? 0,
      text: plural(trade?.overdue.length ?? 0, "export payment is", "export payments are") + " overdue",
      href: "/trade/exports",
      overdue: overdueRows(trade?.overdue ?? []),
    },
    {
      count: trade?.importsOverdue.length ?? 0,
      text: plural(trade?.importsOverdue.length ?? 0, "import payment is", "import payments are") + " past due",
      href: "/trade/imports",
      overdue: overdueRows(trade?.importsOverdue ?? []),
    },
  ].filter((a) => a.count > 0);
  const alertSources = [sees.ledgers && "ledgers", sees.stock && "stock", sees.orders && "orders", sees.trade && "trade"].filter(
    (k): k is "ledgers" | "stock" | "orders" | "trade" => !!k,
  );
  const checking = alertSources.some((k) => !home[k]);
  const checkFailed = alertSources.some((k) => {
    const part = home[k];
    return !!part && "failed" in part;
  });

  const roleText = role ? role[0].toUpperCase() + role.slice(1) : "";
  const dateText = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="space-y-8">
      <div className="-mb-8">
        <PageHeader title="Home" description={`Hello ${session?.user.email ?? ""} (${roleText}). Today is ${dateText}.`} />
      </div>

      <Card className={cn("p-5", alerts.length > 0 && "border-danger-line bg-[#fdf2f2]")}>
        <h2 className="text-[1rem] font-semibold text-ink">Alerts</h2>
        {alerts.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {alerts.map((a) => (
              <li key={a.href}>
                <Link href={a.href} className="text-[0.92rem] font-medium text-danger-ink underline underline-offset-2">
                  {a.text}
                </Link>
                {a.overdue ? (
                  <ul className="mb-2 mt-1 max-h-60 space-y-1 overflow-y-auto pl-4">
                    {a.overdue.map((r) => (
                      <li key={r.s.id}>
                        <Link href={`/trade/shipments/${r.s.id}`} className="text-[0.88rem] text-danger-ink hover:underline">
                          {overdueText(r)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {checking ? <p className="mt-1 text-[0.9rem] text-ink-soft">Checking…</p> : null}
        {checkFailed ? <p className="mt-1 text-[0.9rem] text-ink-soft">Could not load every check.</p> : null}
        {alerts.length === 0 && !checking && !checkFailed ? <p className="mt-1 text-[0.9rem] text-ink-soft">Nothing needs attention</p> : null}
      </Card>

      {allowedActions.length > 0 ? (
        <section>
          <SectionHeading title="Quick actions" />
          <div className="flex flex-wrap gap-2">
            {allowedActions.map((a) => (
              <ButtonLink key={a.label} href={a.href}>
                {a.label}
              </ButtonLink>
            ))}
          </div>
        </section>
      ) : null}

      {sees.ledgers ? (
        <>
          <Section title="Money" href="/ledgers" state={ledgerState}>
            {(f) => (
              <>
                <Stats>
                  <Stat label="Cash in hand (PKR)" value={fmtBal(f.cash)} href="/ledgers/cash-book" />
                  <Stat label="Total bank balance (PKR)" value={fmtBal(f.bankTotalPkr)} href="/ledgers/bank-book" />
                  <Stat label="Total payable to suppliers (PKR)" value={fmtAmt(f.payablePkr)} href="/ledgers/suppliers" />
                  <Stat label="Expenses this month (PKR)" value={fmtAmt(f.monthExpenses)} href="/ledgers/expenses" />
                  <Stat label="Payments made this month (PKR)" value={fmtAmt(f.monthPayments)} hint="To suppliers" href="/ledgers/vouchers" />
                </Stats>
                <ListCard title="Bank accounts" empty="No bank accounts yet.">
                  {f.banks.map(({ b, balance }) => (
                    <Row key={b.id} href={`/ledgers/bank-book?account=${b.id}`} title={b.name} value={`${b.currency} ${fmtBal(balance)}`} />
                  ))}
                </ListCard>
              </>
            )}
          </Section>

          <Section title="Suppliers" href="/ledgers/suppliers" state={ledgerState}>
            {(f) => (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <ListCard title="Top 5 by amount payable (PKR)" empty="Nothing is payable to suppliers.">
                  {f.top.map(({ s, pkr }) => (
                    <Row key={s.id} href={`/ledgers/suppliers/${s.id}`} title={s.name} value={fmtAmt(-pkr)} />
                  ))}
                </ListCard>
                <Card className="p-5">
                  <div className="mb-3 flex items-baseline justify-between gap-3">
                    <Link href="/ledgers/ageing" className="text-[0.95rem] font-semibold text-ink hover:underline">
                      Ageing (PKR)
                    </Link>
                    <span className="text-[0.95rem] font-semibold tabular-nums text-ink">{fmtAmt(f.ageTotal)}</span>
                  </div>
                  <div className="mb-4 flex h-4 gap-0.5 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
                    {f.ageTotal > 0
                      ? f.ageBuckets.map((b) => <span key={b.label} className={b.color} style={{ width: `${(b.amount / f.ageTotal) * 100}%` }} />)
                      : null}
                  </div>
                  <ul className="space-y-1.5 text-[0.9rem]">
                    {f.ageBuckets.map((b) => (
                      <li key={b.label} className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2 text-ink-soft">
                          <span className={cn("h-2.5 w-2.5 rounded-full", b.color)} />
                          {b.label}
                        </span>
                        <span className="tabular-nums text-ink">{fmtAmt(b.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
            )}
          </Section>

          <Section title="Recent vouchers" href="/ledgers/vouchers" state={ledgerState}>
            {(f) => (
              <ListCard empty="No vouchers yet.">
                {f.recent.map((v) => (
                  <Row
                    key={v.id}
                    href="/ledgers/vouchers"
                    title={partyOf(v, f.data, f.L)}
                    detail={`${dateLabel(v.voucher_date)}, ${v.voucher_no ?? "no number"}, ${voucherTypeMeta(v.voucher_type).label}`}
                    value={`PKR ${fmtAmt(v.amount_pkr)}`}
                  />
                ))}
              </ListCard>
            )}
          </Section>
        </>
      ) : null}

      {sees.trade ? (
        <Section title="Trade" href="/trade" state={trade ? { value: trade } : home.trade && "failed" in home.trade ? home.trade : undefined}>
          {(t) => (
            <Stats>
              <Stat label="Export outstanding" value={sumsText(balancesOf(t.receivable))} href="/trade/exports" />
              <Stat
                label="Export overdue"
                value={sumsText(balancesOf(t.overdue))}
                hint={plural(t.overdue.length, "shipment", "shipments")}
                href="/trade/exports"
              />
              <Stat
                label="Due in next 7 days"
                value={sumsText(balancesOf(t.dueSoon))}
                hint={`${plural(t.dueSoon.length, "shipment", "shipments")}, export payments`}
                href="/trade/exports"
              />
              <Stat
                label="Exports in transit"
                value={String(t.inTransit.length)}
                hint={t.inTransit.length > 0 ? sumsText(invoicedOf(t.inTransit)) : undefined}
                href="/trade/exports"
              />
              <Stat label="Import payable outstanding" value={sumsText(balancesOf(t.payable))} href="/trade/imports" />
              <Stat
                label="Imports arriving in 14 days"
                value={String(t.arriving.length)}
                hint={t.arriving.length > 0 ? sumsText(invoicedOf(t.arriving)) : undefined}
                href="/trade/imports"
              />
            </Stats>
          )}
        </Section>
      ) : null}

      {sees.stock ? (
        <Section title="Inventory" href="/inventory" state={home.stock}>
          {(items) => (
            <>
              <Stats>
                <Stat label="Total items" value={String(items.length)} href="/inventory" />
                <Stat label="Low stock" value={String(lowStock.length)} href="/inventory" />
              </Stats>
              {lowStock.length > 0 ? (
                <ListCard title="Low stock items" empty="">
                  {lowStock.slice(0, 5).map((i) => (
                    <Row key={i.id} href={`/inventory/items/${i.id}`} title={i.name} value={`${qtyText(i.onHand)} ${i.unit}`} />
                  ))}
                </ListCard>
              ) : null}
            </>
          )}
        </Section>
      ) : null}
      {sees.stock && seesDocuments ? (
        <Section title="Inventory documents this month" state={home.monthDocuments}>
          {(n) => (
            <Stats>
              {sees.gate ? <Stat label="Gate In this month" value={String(n.gateIn)} href={DOC_KINDS.gate_in.href} /> : null}
              {sees.gate ? <Stat label="Gate Out this month" value={String(n.gateOut)} href={DOC_KINDS.gate_out.href} /> : null}
              {sees.utilization ? <Stat label="Utilization this month" value={String(n.utilization)} href={DOC_KINDS.utilization.href} /> : null}
            </Stats>
          )}
        </Section>
      ) : null}
      {seesDocuments ? (
        <Section title="Recent documents" href="/inventory/documents" state={home.recentDocuments}>
          {(documents) => (
            <ListCard empty="No documents yet.">
              {documents.map((d) => (
                <Row
                  key={d.id}
                  href={`/inventory/documents/${d.id}`}
                  title={d.doc_no}
                  detail={[DOC_KINDS[kindOf(d)].label, dateLabel(d.doc_date), d.supplier_name ?? d.destination].filter(Boolean).join(", ")}
                  value={<StatusPill status={d.status} />}
                />
              ))}
            </ListCard>
          )}
        </Section>
      ) : null}

      {sees.orders ? (
        <Section title="Orders" href="/orders" state={home.orders}>
          {(orders) => (
            <>
              <Stats>
                {ORDER_STATUSES.map((s) => (
                  <Stat key={s} label={s} value={String(orders.filter((o) => o.status === s).length)} href="/orders" />
                ))}
              </Stats>
              <ListCard title="Next deliveries" empty="No deliveries coming up.">
                {orders
                  .filter((o) => isOpenOrder(o) && !!o.delivery_date && o.delivery_date >= today)
                  .sort((a, b) => (a.delivery_date ?? "").localeCompare(b.delivery_date ?? ""))
                  .slice(0, 5)
                  .map((o) => (
                    <Row
                      key={o.id}
                      href={`/orders/${o.id}`}
                      title={o.order_no}
                      detail={`${o.customer_name}, ${dateLabel(o.delivery_date ?? "")}`}
                      value={<Pill>{o.status}</Pill>}
                    />
                  ))}
              </ListCard>
            </>
          )}
        </Section>
      ) : null}

      {sees.costing ? (
        <Section title="Costing" href="/costing-hub" state={home.sheets}>
          {(sheets) => (
            <>
              <Stats>
                <Stat label="Cost sheets" value={String(sheets.count)} href="/costing-hub/sheets" />
              </Stats>
              <ListCard title="Recently updated" empty="No cost sheets yet.">
                {sheets.recent.map((s) => (
                  <Row
                    key={s.id}
                    href={`/costing-hub/sheets/${s.id}`}
                    title={s.title || "Untitled cost sheet"}
                    detail={`Updated ${formatDate(s.updated_at)}`}
                    value={
                      <span className="flex items-center gap-2">
                        <SerialBadge>{serial(s.serial_number)}</SerialBadge>
                        <StatusBadge status={s.status} />
                      </span>
                    }
                  />
                ))}
              </ListCard>
            </>
          )}
        </Section>
      ) : null}

      {sees.attendance ? (
        <Section title="Attendance today" href="/attendance-salary/attendance" state={home.attendance}>
          {(a) => (
            <Stats>
              <Stat label="Marked today" value={String(a.marked)} href="/attendance-salary/attendance" />
              <Stat label="Present" value={String(a.present)} href="/attendance-salary/attendance" />
              <Stat label="Absent" value={String(a.absent)} href="/attendance-salary/attendance" />
            </Stats>
          )}
        </Section>
      ) : null}
      {sees.salary ? (
        <Section title="Salary" href="/attendance-salary/salary" state={home.salary}>
          {(total) => (
            <Stats>
              <Stat
                label={`Final salary, ${monthLabel(monthInputToPeriod(currentMonthInput()))}`}
                value={total === null ? "-" : formatMoney(total, "PKR")}
                hint={total === null ? "Not generated yet" : undefined}
                href="/attendance-salary/salary"
              />
            </Stats>
          )}
        </Section>
      ) : null}
    </div>
  );
}

/* ---------- Building blocks ---------- */

function Section<T>({ title, href, state, children }: { title: string; href?: string; state: Loaded<T> | undefined; children: (value: T) => ReactNode }) {
  return (
    <section>
      <SectionHeading
        title={title}
        action={
          href ? (
            <Link href={href} className="text-[0.9rem] font-medium text-ink-soft hover:text-ink">
              Open
            </Link>
          ) : undefined
        }
      />
      {!state ? (
        <p className="text-[0.9rem] text-ink-soft">Loading…</p>
      ) : "failed" in state ? (
        <p className="text-[0.9rem] text-danger-ink">Could not load</p>
      ) : (
        <div className="space-y-5">{children(state.value)}</div>
      )}
    </section>
  );
}

function Stats({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
}

function Stat({ label, value, hint, href }: { label: string; value: string; hint?: string; href: string }) {
  return (
    <Link href={href}>
      <Card hover className="h-full p-5">
        <p className="text-[0.8rem] font-medium text-ink-soft">{label}</p>
        <p className="mt-1 whitespace-pre-line break-words text-[1.3rem] font-bold tabular-nums text-ink">{value}</p>
        {hint ? <p className="whitespace-pre-line text-[0.8rem] text-ink-soft">{hint}</p> : null}
      </Card>
    </Link>
  );
}

function ListCard({ title, empty, children }: { title?: string; empty: string; children: ReactNode[] }) {
  return (
    <Card className="p-5">
      {title ? <h3 className="mb-1 text-[0.95rem] font-semibold text-ink">{title}</h3> : null}
      {children.length === 0 ? <p className="text-[0.9rem] text-ink-soft">{empty}</p> : <ul className="divide-y divide-hairline">{children}</ul>}
    </Card>
  );
}

function Row({ href, title, detail, value }: { href: string; title: string; detail?: string; value: ReactNode }) {
  return (
    <li>
      <Link href={href} className="group flex items-center justify-between gap-4 py-2.5 text-[0.92rem]">
        <span className="min-w-0">
          <span className="block truncate font-medium text-ink group-hover:underline">{title}</span>
          {detail ? <span className="block text-[0.8rem] text-ink-soft">{detail}</span> : null}
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-ink">{value}</span>
      </Link>
    </li>
  );
}
