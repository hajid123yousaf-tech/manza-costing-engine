import * as XLSX from "xlsx-js-style";
import { BORDER } from "./excel";
import { round2, type ReportTable } from "./ledgers";

/** Same idea as attendanceSalaryExcel's CellStyle — broader than excel.ts's exact `Style` union. */
interface CellStyle {
  font?: { bold?: boolean; sz?: number; strike?: boolean; italic?: boolean };
  border?: typeof BORDER;
  fill?: { patternType?: string; fgColor?: { rgb: string } };
  numFmt?: string;
  alignment?: {
    horizontal?: "left" | "center" | "right";
    vertical?: "top" | "center" | "bottom";
    wrapText?: boolean;
  };
}

const NUM_FMT = "#,##0.00";

function style(opts: { bold?: boolean; strike?: boolean; right?: boolean; header?: boolean; number?: boolean }): CellStyle {
  return {
    font: { bold: opts.bold || opts.header, strike: opts.strike },
    border: BORDER,
    fill: opts.header ? { patternType: "solid", fgColor: { rgb: "F0F0F0" } } : undefined,
    numFmt: opts.number ? NUM_FMT : undefined,
    alignment: { horizontal: opts.right ? "right" : "left", vertical: "top", wrapText: !opts.right },
  };
}

const TITLE: CellStyle = { font: { bold: true, sz: 14 }, alignment: { horizontal: "center" } };
const SUBTITLE: CellStyle = { alignment: { horizontal: "center" } };
const SECTION: CellStyle = { font: { bold: true, sz: 12 } };
const PLAIN: CellStyle = { alignment: { horizontal: "left", vertical: "top" } };
const PLAIN_BOLD: CellStyle = { font: { bold: true }, alignment: { horizontal: "left", vertical: "top" } };

function filenameSafe(name: string): string {
  return name.replace(/[^\w\- ]+/g, "").replace(/\s+/g, " ").trim();
}

export interface ExcelSheet {
  /** Worksheet tab name (max 31 chars, sanitized). */
  name: string;
  /** Centered lines under the "MANZA TEXTILE MILLS" title. */
  subtitles: string[];
  /** Left-aligned "Label: value" lines above the tables (statement header). */
  info?: { label: string; value: string }[];
  tables: ReportTable[];
  /** Plain lines after the tables (signature lines). */
  footer?: string[];
}

function buildSheet(sheet: ExcelSheet): XLSX.WorkSheet {
  const ws: Record<string, unknown> = {};
  const merges: { s: { r: number; c: number }; e: { r: number; c: number } }[] = [];
  const lastCol = Math.max(1, ...sheet.tables.map((t) => t.headers.length)) - 1;
  let maxR = 0;
  let maxC = 0;

  function put(r: number, c: number, v: string | number, s: CellStyle) {
    ws[XLSX.utils.encode_cell({ r, c })] = { v, t: typeof v === "number" ? "n" : "s", s };
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  function fullRow(r: number, v: string, s: CellStyle) {
    put(r, 0, v, s);
    for (let c = 1; c <= lastCol; c++) put(r, c, "", s);
    if (lastCol > 0) merges.push({ s: { r, c: 0 }, e: { r, c: lastCol } });
  }

  let r = 0;
  fullRow(r++, "MANZA TEXTILE MILLS", TITLE);
  for (const s of sheet.subtitles) fullRow(r++, s, SUBTITLE);
  r++;

  if (sheet.info?.length) {
    for (const i of sheet.info) {
      put(r, 0, i.label, PLAIN_BOLD);
      put(r, 1, i.value, PLAIN);
      if (lastCol > 1) merges.push({ s: { r, c: 1 }, e: { r, c: lastCol } });
      r++;
    }
    r++;
  }

  for (const t of sheet.tables) {
    if (t.title) put(r++, 0, t.title, SECTION);
    t.headers.forEach((h, c) => put(r, c, h, style({ header: true, right: t.numeric[c] })));
    r++;
    for (const row of t.rows) {
      const bold = row.kind === "total";
      const strike = row.kind === "void";
      row.cells.forEach((cell, c) => {
        const right = t.numeric[c];
        if (typeof cell === "number") put(r, c, round2(cell), style({ bold, strike, right: true, number: true }));
        else put(r, c, cell ?? "", style({ bold, strike, right }));
      });
      r++;
    }
    r++;
  }

  if (sheet.footer?.length) {
    r++;
    for (const f of sheet.footer) put(r++, 0, f, PLAIN);
  }

  ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } });
  if (merges.length) ws["!merges"] = merges;
  const widths = sheet.tables[0]?.widths ?? sheet.tables[0]?.headers.map(() => 16) ?? [20];
  ws["!cols"] = widths.map((wch) => ({ wch }));
  return ws as XLSX.WorkSheet;
}

export function downloadReportExcel(filename: string, sheets: ExcelSheet[]): void {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const s of sheets) {
    let name = s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || "Sheet";
    let n = 2;
    while (used.has(name)) name = `${name.slice(0, 28)} ${n++}`;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, buildSheet(s), name);
  }
  XLSX.writeFile(wb, `${filenameSafe(filename) || "Ledger"}.xlsx`);
}
