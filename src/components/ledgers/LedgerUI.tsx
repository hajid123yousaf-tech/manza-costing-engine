"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Download, Pencil, Printer } from "lucide-react";
import { moduleFor, useAuth } from "@/lib/auth";
import { Button, Card, cn } from "@/components/ui";
import { usePagedRows } from "@/components/usePagedRows";
import {
  fmtAmt,
  periodFor,
  type AgeingMode,
  type Cell,
  type Period,
  type PeriodPreset,
  type ReportTable,
} from "@/lib/ledgers";

/* ---------- Module sub-navigation ---------- */

export const LEDGER_SECTIONS = [
  { href: "/ledgers", label: "Overview" },
  { href: "/ledgers/vouchers", label: "Vouchers" },
  { href: "/ledgers/suppliers", label: "Suppliers" },
  { href: "/ledgers/ageing", label: "Ageing" },
  { href: "/ledgers/expenses", label: "Expenses" },
  { href: "/ledgers/cash-book", label: "Cash book" },
  { href: "/ledgers/bank-book", label: "Bank book" },
  { href: "/ledgers/employees", label: "Employees" },
  { href: "/ledgers/settings", label: "Settings" },
];

export function LedgersSubNav() {
  const pathname = usePathname() || "/ledgers";
  return (
    <nav className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-1 rounded-full border border-hairline bg-surface p-1">
        {LEDGER_SECTIONS.map((s) => {
          const active =
            s.href === "/ledgers" ? pathname === "/ledgers" : pathname === s.href || pathname.startsWith(`${s.href}/`);
          return (
            <li key={s.href}>
              <Link
                href={s.href}
                className={cn(
                  "block whitespace-nowrap rounded-full px-3.5 py-1.5 text-[0.85rem] font-medium transition-colors",
                  active ? "bg-lime text-ink" : "text-ink-soft hover:bg-canvas hover:text-ink",
                )}
              >
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/* ---------- Period filter ---------- */

const PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_fy", label: "This financial year" },
  { value: "custom", label: "Custom range" },
];

/**
 * The chosen dates of a page. The range is worked out only when the option or the
 * custom dates change, so it is safe to use as a dependency.
 */
export function usePeriod(initial: PeriodPreset): [Period, (p: Period) => void] {
  const [{ preset, from, to }, setChoice] = useState<Period>({ preset: initial, from: null, to: null });
  const period = useMemo(() => periodFor(preset, { from: from ?? "", to: to ?? "" }), [preset, from, to]);
  const setPeriod = useCallback(
    (p: Period) => setChoice(p.preset === "custom" ? p : { preset: p.preset, from: null, to: null }),
    [],
  );
  return [period, setPeriod];
}

export function PeriodFilter({
  period,
  onChange,
  allowAll = false,
}: {
  period: Period;
  onChange: (p: Period) => void;
  allowAll?: boolean;
}) {
  const [from, setFrom] = useState(period.from ?? "");
  const [to, setTo] = useState(period.to ?? "");
  const presets = allowAll ? [{ value: "all" as PeriodPreset, label: "All dates" }, ...PRESETS] : PRESETS;

  function pick(preset: PeriodPreset) {
    if (preset === "custom") {
      const f = from || period.from || "";
      const t = to || period.to || "";
      setFrom(f);
      setTo(t);
      onChange(periodFor("custom", { from: f, to: t }));
    } else {
      onChange(periodFor(preset));
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1 rounded-full border border-hairline bg-canvas p-1">
        {presets.map((p) => (
          <button
            key={p.value}
            type="button"
            onClick={() => pick(p.value)}
            className={cn(
              "rounded-full px-3 py-1.5 text-[0.82rem] font-medium transition-colors",
              period.preset === p.value ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      {period.preset === "custom" ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            className="field max-w-[11rem]"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              onChange(periodFor("custom", { from: e.target.value, to }));
            }}
            aria-label="From date"
          />
          <span className="text-[0.85rem] text-ink-soft">to</span>
          <input
            type="date"
            className="field max-w-[11rem]"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              onChange(periodFor("custom", { from, to: e.target.value }));
            }}
            aria-label="To date"
          />
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Print + Excel buttons ---------- */

export function ExportButtons({
  onPrint,
  onExcel,
  children,
}: {
  onPrint: () => void;
  onExcel: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={onPrint}>
        <Printer size={16} /> Print
      </Button>
      <Button onClick={onExcel}>
        <Download size={16} /> Excel
      </Button>
      {children}
    </div>
  );
}

/**
 * Printable reports can have thousands of rows, so they exist only while printing.
 * `print(mode)` renders the report, opens the browser print dialog once it is on the
 * page, and the report is removed again when printing ends. `mode` is null the rest of
 * the time. Printing from the browser itself (Ctrl+P) prints the `main` report.
 */
export function usePrintMode<T extends string>(main: T) {
  const [req, setReq] = useState<{ mode: T; openDialog: boolean } | null>(null);
  useEffect(() => {
    const before = () => flushSync(() => setReq((r) => r ?? { mode: main, openDialog: false }));
    const after = () => setReq(null);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, [main]);
  useEffect(() => {
    if (!req?.openDialog) return;
    const id = window.setTimeout(() => window.print(), 60);
    return () => window.clearTimeout(id);
  }, [req]);
  return {
    mode: req?.mode ?? null,
    print: (mode: T = main) => setReq({ mode, openDialog: true }),
  };
}

/* ---------- Report table (screen) ---------- */

/** Current path + query, so an edit page can send the user back here afterwards. */
function useHere(): string {
  const pathname = usePathname();
  const [here, setHere] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setHere(window.location.pathname + window.location.search), 0);
    return () => window.clearTimeout(id);
  }, [pathname]);
  return here;
}

/** Only follow same-site relative paths from a ?back= parameter. */
export function safeBack(raw: string | null): string | null {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : null;
}

export function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  return typeof c === "number" ? fmtAmt(c) : c;
}

export function ReportTableView({
  table,
  emptyText = "Nothing to show for this period.",
  className,
}: {
  table: ReportTable;
  emptyText?: string;
  className?: string;
}) {
  const entryRows = table.rows.filter((r) => r.kind !== "total").length;
  /** The total rows at the top (opening) and bottom (closing) stay outside the pages. */
  const { top, middle, bottom } = useMemo(() => {
    const all = table.rows;
    let start = 0;
    let end = all.length;
    while (start < end && all[start].kind === "total") start += 1;
    while (end > start && all[end - 1].kind === "total") end -= 1;
    return { top: all.slice(0, start), middle: all.slice(start, end), bottom: all.slice(end) };
  }, [table.rows]);
  const paged = usePagedRows(middle, table.rows);
  const shown = [...(paged.page === 0 ? top : []), ...paged.rows, ...bottom];
  const { can } = useAuth();
  /** An entry's source may sit in another module (salary, advances), so check that one. */
  const canEditHref = (href: string) => {
    const m = moduleFor(href.split("?")[0]);
    return !!m && can(m, "edit");
  };
  const editable = table.rows.some((r) => r.editHref && canEditHref(r.editHref));
  const back = useHere();
  const withBack = (href: string) =>
    back && !href.includes("back=") ? `${href}${href.includes("?") ? "&" : "?"}back=${encodeURIComponent(back)}` : href;
  const card = (
    <Card className={cn("overflow-hidden", !paged.pager && className)}>
      {table.title ? (
        <div className="border-b border-hairline px-4 py-3 text-[0.95rem] font-semibold text-ink">{table.title}</div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[0.9rem]">
          <thead>
            <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
              {table.headers.map((h, i) => (
                <th
                  key={h + i}
                  className={cn("whitespace-nowrap px-4 py-3 font-medium", table.numeric[i] && "text-right")}
                >
                  {h}
                </th>
              ))}
              {editable ? <th className="w-10 px-2 py-3" aria-label="Edit" /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, ri) => (
              <tr
                key={ri}
                className={cn(
                  "border-b border-hairline last:border-0",
                  row.kind === "total" && "bg-canvas font-semibold text-ink",
                  row.kind === "void" && "text-ink-soft line-through opacity-60",
                )}
              >
                {row.cells.map((c, ci) => (
                  <td
                    key={ci}
                    className={cn(
                      "px-4 py-2",
                      table.numeric[ci]
                        ? "whitespace-nowrap text-right tabular-nums"
                        : ci === 0
                          ? "whitespace-nowrap"
                          : "",
                      row.kind !== "total" && !table.numeric[ci] && ci > 0 && "text-ink",
                    )}
                  >
                    {ci === 0 && row.href ? (
                      <Link href={row.href} className="font-medium text-ink underline-offset-2 hover:underline">
                        {cellText(c)}
                      </Link>
                    ) : (
                      cellText(c)
                    )}
                  </td>
                ))}
                {editable ? (
                  <td className="px-2 py-1.5 text-right">
                    {row.editHref && canEditHref(row.editHref) ? (
                      <Link
                        href={withBack(row.editHref)}
                        title="Edit this entry"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-soft no-underline hover:bg-canvas hover:text-ink"
                        style={{ textDecoration: "none" }}
                      >
                        <Pencil size={14} />
                      </Link>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
            {entryRows === 0 && !table.rows.some((r) => r.kind === "total") ? (
              <tr>
                <td colSpan={table.headers.length + (editable ? 1 : 0)} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                  {emptyText}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Card>
  );
  return paged.pager ? (
    <div className={className}>
      {card}
      {paged.pager}
    </div>
  ) : (
    card
  );
}

/* ---------- Print views ---------- */

function PrintTable({ table }: { table: ReportTable }) {
  return (
    <>
      {table.title ? <p className="pp-section">{table.title}</p> : null}
      <table>
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={h + i} className={table.numeric[i] ? "v" : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr key={ri} style={row.kind === "void" ? { textDecoration: "line-through", color: "#555" } : undefined}>
              {row.cells.map((c, ci) => (
                <td
                  key={ci}
                  className={cn(table.numeric[ci] && "v", row.kind === "total" && "b") || undefined}
                >
                  {cellText(c)}
                </td>
              ))}
            </tr>
          ))}
          {table.rows.length === 0 ? (
            <tr>
              <td colSpan={table.headers.length}>No entries.</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </>
  );
}

/** Plain black-and-white print layout (reuses the app's `.print-plain` styles). */
export function PrintReport({
  title,
  subtitles,
  tables,
  landscape = false,
}: {
  title: string;
  subtitles: string[];
  tables: ReportTable[];
  landscape?: boolean;
}) {
  return (
    <div className={cn("print-plain hidden print:block", landscape && "landscape")}>
      <p className="pp-hdr">MANZA TEXTILE MILLS</p>
      <p className="pp-sub" style={{ marginBottom: 2, fontWeight: 600 }}>
        {title}
      </p>
      <p className="pp-sub">{subtitles.join(" · ")}</p>
      {tables.map((t, i) => (
        <PrintTable key={i} table={t} />
      ))}
      <p className="pp-sub" style={{ marginTop: 12, textAlign: "left" }}>
        Printed {new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
      </p>
    </div>
  );
}

/** A4 "Statement of Account" for a supplier — formal header, ledger, signature lines. */
export function StatementPrint({
  supplierName,
  address,
  ntn,
  currency,
  period,
  table,
}: {
  supplierName: string;
  address: string | null;
  ntn: string | null;
  currency: string;
  period: string;
  table: ReportTable;
}) {
  const sig: React.CSSProperties = {
    flex: 1,
    borderTop: "1px solid #000",
    paddingTop: 4,
    fontSize: 11,
    textAlign: "center",
  };
  return (
    <div className="print-plain hidden print:block">
      <style>{"@media print { @page { size: A4 portrait; margin: 14mm; } }"}</style>
      <p className="pp-hdr" style={{ fontSize: 18 }}>
        Manza Textile Mills
      </p>
      <p className="pp-sub" style={{ fontSize: 13, fontWeight: 700, color: "#000", marginBottom: 16 }}>
        STATEMENT OF ACCOUNT
      </p>
      <table style={{ marginBottom: 14 }}>
        <tbody>
          <tr>
            <td style={{ width: "22%", fontWeight: 700 }}>Supplier</td>
            <td>{supplierName}</td>
          </tr>
          <tr>
            <td style={{ fontWeight: 700 }}>Address</td>
            <td>{address || "—"}</td>
          </tr>
          {ntn ? (
            <tr>
              <td style={{ fontWeight: 700 }}>NTN</td>
              <td>{ntn}</td>
            </tr>
          ) : null}
          <tr>
            <td style={{ fontWeight: 700 }}>Period</td>
            <td>{period}</td>
          </tr>
          <tr>
            <td style={{ fontWeight: 700 }}>Currency</td>
            <td>{currency}</td>
          </tr>
        </tbody>
      </table>
      <PrintTable table={table} />
      <div style={{ display: "flex", gap: 40, marginTop: 70 }}>
        <div style={sig}>Prepared by</div>
        <div style={sig}>Checked by</div>
        <div style={sig}>Supplier&apos;s acknowledgement</div>
      </div>
      <p className="pp-sub" style={{ marginTop: 18, textAlign: "left" }}>
        Generated {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
      </p>
    </div>
  );
}

/* ---------- Ageing mode toggle ---------- */

export function AgeFromToggle({ mode, onChange }: { mode: AgeingMode; onChange: (m: AgeingMode) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[0.85rem] font-medium text-ink-soft">Age from:</span>
      <div className="inline-flex gap-1 rounded-full border border-hairline bg-canvas p-1">
        {([
          { v: "bill", label: "Bill date" },
          { v: "due", label: "Due date" },
        ] as const).map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            className={cn(
              "rounded-full px-3 py-1.5 text-[0.82rem] font-medium transition-colors",
              mode === o.v ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Small helpers ---------- */

export function TwoStepButton({
  label,
  confirmLabel,
  onConfirm,
  variant = "danger",
  disabled,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  variant?: "danger" | "secondary";
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  if (!armed)
    return (
      <Button variant={variant} disabled={disabled} onClick={() => setArmed(true)}>
        {label}
      </Button>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button variant="ghost" onClick={() => setArmed(false)}>
        Cancel
      </Button>
      <Button
        variant={variant}
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
    </span>
  );
}
