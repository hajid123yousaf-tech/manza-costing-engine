"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Pencil, RotateCcw, X } from "lucide-react";
import { AddOrEdit, EditOnly, useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { clearCache } from "@/lib/dataCache";
import { VOUCHER_COLUMNS, useLedgerData, type LedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  VOUCHER_TYPES,
  dateLabel,
  fmtAmt,
  inPeriod,
  isSupplierType,
  modeLabel,
  periodFor,
  periodLabel,
  rateFor,
  todayIso,
  voidedText,
  voucherParticulars,
  voucherTypeMeta,
  type LedgerAuditEntry,
  type LedgerVoucher,
  type Lookups,
  type PaymentMode,
  type ReportTable,
  type VoucherType,
} from "@/lib/ledgers";
import {
  Button,
  Card,
  ErrorNote,
  Field,
  PageHeader,
  Pill,
  SectionHeading,
  Spinner,
  SuccessNote,
  cn,
} from "@/components/ui";
import { ExportButtons, PeriodFilter, PrintReport, safeBack, usePeriod, usePrintMode } from "@/components/ledgers/LedgerUI";
import { useFormDraft, type FormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { usePagedRows } from "@/components/usePagedRows";

/* ---------- Form model ---------- */

interface FormState {
  id: string | null;
  voucher_no: string | null;
  voucher_type: VoucherType | null;
  voucher_date: string;
  supplier_id: string;
  expense_category_id: string;
  employee_id: string;
  payment_mode: PaymentMode | "";
  bank_account_id: string;
  to_mode: PaymentMode | "";
  to_bank_account_id: string;
  amount: string;
  currency: string;
  exchange_rate: string;
  description: string;
  reference_no: string;
  due_date: string;
}

function blankForm(): FormState {
  return {
    id: null,
    voucher_no: null,
    voucher_type: null,
    voucher_date: todayIso(),
    supplier_id: "",
    expense_category_id: "",
    employee_id: "",
    payment_mode: "",
    bank_account_id: "",
    to_mode: "",
    to_bank_account_id: "",
    amount: "",
    currency: "PKR",
    exchange_rate: "1",
    description: "",
    reference_no: "",
    due_date: "",
  };
}

function formFromVoucher(v: LedgerVoucher): FormState {
  return {
    id: v.id,
    voucher_no: v.voucher_no,
    voucher_type: v.voucher_type,
    voucher_date: v.voucher_date,
    supplier_id: v.supplier_id ?? "",
    expense_category_id: v.expense_category_id ?? "",
    employee_id: v.employee_id ?? "",
    payment_mode: v.payment_mode ?? "",
    bank_account_id: v.bank_account_id ?? "",
    to_mode: v.to_mode ?? "",
    to_bank_account_id: v.to_bank_account_id ?? "",
    amount: String(v.amount),
    currency: v.currency,
    exchange_rate: String(v.exchange_rate),
    description: v.description ?? "",
    reference_no: v.reference_no ?? "",
    due_date: v.due_date ?? "",
  };
}

const needsMode = (t: VoucherType) =>
  t === "supplier_payment" || t === "expense" || t === "receipt" || t === "transfer";

/** Builds the insert/update row for a type — fields the type doesn't use are sent as null. */
function buildPayload(f: FormState, data: LedgerData): { payload?: Record<string, unknown>; error?: string } {
  const t = f.voucher_type;
  if (!t) return { error: "Choose a voucher type." };
  if (!f.voucher_date) return { error: "Enter the voucher date." };
  const amount = Number(f.amount);
  if (!(amount > 0)) return { error: "Enter an amount greater than zero." };
  const rate = f.currency === "PKR" ? 1 : Number(f.exchange_rate);
  if (!(rate > 0)) return { error: "Enter an exchange rate greater than zero." };

  if (isSupplierType(t)) {
    if (!f.supplier_id) return { error: "Choose a supplier." };
    const s = data.suppliers.find((x) => x.id === f.supplier_id);
    if (s && s.currency !== f.currency)
      return { error: `This supplier is kept in ${s.currency}. The voucher currency must be ${s.currency}.` };
  }
  if (t === "expense" && !f.expense_category_id) return { error: "Choose an expense category." };
  if (needsMode(t)) {
    if (!f.payment_mode) return { error: t === "transfer" ? "Choose where the money comes from." : "Choose cash or bank." };
    if (f.payment_mode === "bank" && !f.bank_account_id) return { error: "Choose the bank account." };
  }
  if (t === "transfer") {
    if (!f.to_mode) return { error: "Choose where the money goes to." };
    if (f.to_mode === "bank" && !f.to_bank_account_id) return { error: "Choose the destination bank account." };
    const same =
      f.payment_mode === f.to_mode && (f.payment_mode === "cash" || f.bank_account_id === f.to_bank_account_id);
    if (same) return { error: "Source and destination must be different." };
  }

  const mode = needsMode(t) ? f.payment_mode : "";
  return {
    payload: {
      voucher_date: f.voucher_date,
      supplier_id: isSupplierType(t) ? f.supplier_id : null,
      expense_category_id: t === "expense" ? f.expense_category_id : null,
      employee_id: t === "expense" && f.employee_id ? f.employee_id : null,
      payment_mode: mode || null,
      bank_account_id: mode === "bank" ? f.bank_account_id : null,
      to_mode: t === "transfer" ? f.to_mode : null,
      to_bank_account_id: t === "transfer" && f.to_mode === "bank" ? f.to_bank_account_id : null,
      amount,
      currency: f.currency,
      exchange_rate: rate,
      description: f.description.trim() || null,
      reference_no: f.reference_no.trim() || null,
      due_date: t === "purchase_bill" && f.due_date ? f.due_date : null,
    },
  };
}

/* ---------- Page ---------- */

export default function VouchersPage() {
  const { can } = useAuth();
  const canEdit = can("ledgers", "edit");
  const { data, lookups: L, error, setError, loading, applyVoucher } = useLedgerData();
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<LedgerVoucher | null>(null);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const router = useRouter();
  const [period, setPeriod] = usePeriod("this_month");
  const { mode: printing, print } = usePrintMode("report");
  /** Set when the form was opened from a ledger's edit link: Save / Cancel return there. */
  const [backTo, setBackTo] = useState<string | null>(null);
  const [deepLinkDone, setDeepLinkDone] = useState(false);

  // ?edit=<voucher id>&back=<path> — opened from the pencil on any ledger row.
  // Read directly rather than via useSearchParams so the page needs no Suspense boundary.
  useEffect(() => {
    if (!data || deepLinkDone) return;
    const q = new URLSearchParams(window.location.search);
    const id = q.get("edit");
    const v = id ? data.vouchers.find((x) => x.id === id) : null;
    void (async () => {
      setDeepLinkDone(true);
      if (!id || !canEdit) return;
      if (!v) {
        setError("That voucher was not found.");
        return;
      }
      setBackTo(safeBack(q.get("back")));
      setPeriod(periodFor("all"));
      if (v.status === "void") {
        setNotice(`Voucher ${v.voucher_no ?? ""} is void. Restore it first to edit it.`);
        return;
      }
      setForm(formFromVoucher(v));
    })();
  }, [data, deepLinkDone, setError, canEdit, setPeriod]);

  const draft = useFormDraft("voucher", form, setForm, { id: form?.id, active: !!form });

  function closeForm() {
    draft.clear();
    setForm(null);
    if (backTo) {
      const to = backTo;
      setBackTo(null);
      router.push(to);
    }
  }

  const [typeFilter, setTypeFilter] = useState<VoucherType | "all">("all");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState<PaymentMode | "all">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "posted" | "void">("all");
  const [searchText, setSearchText] = useState("");
  /** What the list is filtered by: the search box, once typing has paused. */
  const [search, setSearch] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setSearch(searchText), 300);
    return () => window.clearTimeout(id);
  }, [searchText]);

  /** Newest first. Sorted once, so a filter only has to pick rows. */
  const newestFirst = useMemo(
    () =>
      [...(data?.vouchers ?? [])].sort(
        (a, b) => b.voucher_date.localeCompare(a.voucher_date) || b.created_at.localeCompare(a.created_at),
      ),
    [data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return newestFirst.filter(
      (v) =>
        inPeriod(v.voucher_date, period) &&
        (typeFilter === "all" || v.voucher_type === typeFilter) &&
        (supplierFilter === "all" || v.supplier_id === supplierFilter) &&
        (modeFilter === "all" || v.payment_mode === modeFilter || v.to_mode === modeFilter) &&
        (statusFilter === "all" || v.status === statusFilter) &&
        (!q ||
          (v.voucher_no ?? "").toLowerCase().includes(q) ||
          (v.reference_no ?? "").toLowerCase().includes(q) ||
          (v.description ?? "").toLowerCase().includes(q)),
    );
  }, [newestFirst, period, typeFilter, supplierFilter, modeFilter, statusFilter, search]);

  const paged = usePagedRows(
    filtered,
    [period.from, period.to, typeFilter, supplierFilter, modeFilter, statusFilter, search].join("|"),
  );

  const employeeName = useMemo(
    () => new Map((data?.employees ?? []).map((e) => [e.id, e.name])),
    [data],
  );

  /** Every filtered voucher, for print and Excel. Built only when one of them is asked for. */
  const buildTable = useCallback((): ReportTable | null => {
    if (!L) return null;
    const withEmployee = (v: LedgerVoucher) =>
      v.employee_id ? ` · Employee: ${employeeName.get(v.employee_id) ?? "—"}` : "";
    return {
      headers: ["Date", "Voucher No", "Type", "Particulars", "Reference", "Mode", "Currency", "Amount", "PKR"],
      numeric: [false, false, false, false, false, false, false, true, true],
      widths: [13, 12, 16, 42, 16, 16, 9, 15, 15],
      rows: filtered.map((v) => ({
        kind: v.status === "void" ? ("void" as const) : undefined,
        cells: [
          dateLabel(v.voucher_date),
          v.voucher_no ?? "—",
          voucherTypeMeta(v.voucher_type).label,
          voucherParticulars(v, L) + withEmployee(v) + (v.status === "void" ? ` [VOID: ${v.void_reason ?? ""}]` : ""),
          v.reference_no ?? "",
          v.voucher_type === "transfer"
            ? `${modeLabel(L, v.payment_mode, v.bank_account_id)} → ${modeLabel(L, v.to_mode, v.to_bank_account_id)}`
            : v.payment_mode
              ? modeLabel(L, v.payment_mode, v.bank_account_id)
              : "",
          v.currency,
          v.amount,
          v.amount_pkr,
        ],
      })),
    };
  }, [filtered, L, employeeName]);

  const printTable = useMemo(() => (printing ? buildTable() : null), [printing, buildTable]);

  const filterSummary = useMemo(() => {
    const parts = [periodLabel(period)];
    if (typeFilter !== "all") parts.push(voucherTypeMeta(typeFilter).label);
    if (supplierFilter !== "all" && L) parts.push(L.supplier.get(supplierFilter)?.name ?? "");
    if (modeFilter !== "all") parts.push(modeFilter === "cash" ? "Cash" : "Bank");
    if (statusFilter !== "all") parts.push(statusFilter === "void" ? "Void only" : "Posted only");
    if (search.trim()) parts.push(`Search "${search.trim()}"`);
    return parts;
  }, [period, typeFilter, supplierFilter, modeFilter, statusFilter, search, L]);

  async function save() {
    if (!form || !data) return;
    const { payload, error: err } = buildPayload(form, data);
    if (err || !payload) {
      setError(err ?? "Check the form.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    const res = form.id
      ? await supabase.from("ledger_vouchers").update(payload).eq("id", form.id).select(VOUCHER_COLUMNS).single()
      : await supabase
          .from("ledger_vouchers")
          .insert({ ...payload, voucher_type: form.voucher_type })
          .select(VOUCHER_COLUMNS)
          .single();
    setSaving(false);
    if (res.error) {
      clearCache("ledger_vouchers", "salary_payments");
      setError(res.error.message);
      return;
    }
    const saved = res.data as unknown as LedgerVoucher;
    const no = saved.voucher_no ?? "";
    setNotice(form.id ? `Voucher ${no} updated.` : `Voucher saved as ${no}.`);
    applyVoucher(saved);
    closeForm();
  }

  async function confirmVoid(v: LedgerVoucher) {
    const reason = voidReason.trim();
    if (!reason) {
      setError("Enter a reason to void this voucher.");
      return;
    }
    setError(null);
    const { data: saved, error: err } = await supabase
      .from("ledger_vouchers")
      .update({ status: "void", void_reason: reason })
      .eq("id", v.id)
      .select(VOUCHER_COLUMNS)
      .single();
    if (err) {
      clearCache("ledger_vouchers", "salary_payments");
      setError(err.message);
      return;
    }
    setVoidingId(null);
    setVoidReason("");
    setNotice(`Voucher ${v.voucher_no ?? ""} voided.`);
    applyVoucher(saved as unknown as LedgerVoucher);
  }

  async function restore(v: LedgerVoucher) {
    setError(null);
    const { data: saved, error: err } = await supabase
      .from("ledger_vouchers")
      .update({ status: "posted", void_reason: null })
      .eq("id", v.id)
      .select(VOUCHER_COLUMNS)
      .single();
    if (err) {
      clearCache("ledger_vouchers", "salary_payments");
      setError(err.message);
      return;
    }
    setNotice(`Voucher ${v.voucher_no ?? ""} restored.`);
    applyVoucher(saved as unknown as LedgerVoucher);
  }

  const suppliersForFilter = data?.suppliers ?? [];

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Vouchers" description="Every bill, payment, debit note, expense, receipt and transfer.">
          <AddOrEdit>
            {!form ? (
              <Button
                variant="primary"
                onClick={() => {
                  setNotice(null);
                  setForm(blankForm());
                }}
              >
                New voucher
              </Button>
            ) : null}
          </AddOrEdit>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        {loading || !data || !L ? (
          error ? null : <Spinner label="Loading vouchers…" />
        ) : (
          <>
            <AddOrEdit>
              {form ? (
                <VoucherForm
                  form={form}
                  draft={draft}
                  setForm={setForm}
                  data={data}
                  L={L}
                  saving={saving}
                  onSave={save}
                  onCancel={closeForm}
                />
              ) : null}
            </AddOrEdit>

            <Card className="mb-5 p-5">
              <div className="flex flex-col gap-4">
                <PeriodFilter period={period} onChange={setPeriod} allowAll />
                <div className="flex flex-wrap gap-2">
                  <select className="field max-w-[12rem]" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as VoucherType | "all")} aria-label="Type">
                    <option value="all">All types</option>
                    {VOUCHER_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.code} · {t.label}
                      </option>
                    ))}
                  </select>
                  <select className="field max-w-[14rem]" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} aria-label="Supplier">
                    <option value="all">All suppliers</option>
                    {suppliersForFilter.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select className="field max-w-[9rem]" value={modeFilter} onChange={(e) => setModeFilter(e.target.value as PaymentMode | "all")} aria-label="Mode">
                    <option value="all">Any mode</option>
                    <option value="cash">Cash</option>
                    <option value="bank">Bank</option>
                  </select>
                  <select className="field max-w-[9rem]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | "posted" | "void")} aria-label="Status">
                    <option value="all">Any status</option>
                    <option value="posted">Posted</option>
                    <option value="void">Void</option>
                  </select>
                  <input
                    className="field max-w-[16rem]"
                    placeholder="Search no., reference, description"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                  />
                </div>
              </div>
            </Card>

            <SectionHeading
              title={`${filtered.length} voucher${filtered.length === 1 ? "" : "s"}`}
              description={filterSummary.join(" · ")}
              action={
                <ExportButtons
                  onPrint={() => print()}
                  onExcel={() => {
                    const table = buildTable();
                    if (!table) return;
                    downloadReportExcel(`Vouchers ${periodLabel(period)}`, [
                      { name: "Vouchers", subtitles: ["Voucher list", filterSummary.join(" · ")], tables: [table] },
                    ]);
                  }}
                />
              }
            />

            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.9rem]">
                  <thead>
                    <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Voucher No</th>
                      <th className="px-4 py-3 font-medium">Particulars</th>
                      <th className="px-4 py-3 font-medium">Reference</th>
                      <th className="px-4 py-3 text-right font-medium">Amount</th>
                      <th className="px-4 py-3 text-right font-medium">PKR</th>
                      <th className="px-4 py-3 font-medium">By</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {paged.rows.map((v) => {
                      const isVoid = v.status === "void";
                      return (
                        <tr key={v.id} className="border-b border-hairline align-top last:border-0">
                          <td className={cn("whitespace-nowrap px-4 py-2.5 text-ink-soft", isVoid && "line-through opacity-60")}>
                            {dateLabel(v.voucher_date)}
                          </td>
                          <td className={cn("whitespace-nowrap px-4 py-2.5 font-medium text-ink", isVoid && "line-through opacity-60")}>
                            {v.voucher_no ?? "—"}
                          </td>
                          <td className="min-w-[16rem] px-4 py-2.5">
                            <span className={cn("block text-ink", isVoid && "line-through opacity-60")}>
                              {voucherParticulars(v, L)}
                            </span>
                            <span className="text-[0.78rem] text-ink-soft">
                              {voucherTypeMeta(v.voucher_type).label}
                              {v.due_date ? ` · Due ${dateLabel(v.due_date)}` : ""}
                              {v.employee_id ? ` · Employee: ${employeeName.get(v.employee_id) ?? "—"}` : ""}
                            </span>
                            {isVoid ? (
                              <span className="block text-[0.78rem] text-danger-ink">{voidedText(v)}</span>
                            ) : null}
                          </td>
                          <td className={cn("px-4 py-2.5 text-ink-soft", isVoid && "line-through opacity-60")}>{v.reference_no || "—"}</td>
                          <td className={cn("whitespace-nowrap px-4 py-2.5 text-right tabular-nums font-medium text-ink", isVoid && "line-through opacity-60")}>
                            {v.currency} {fmtAmt(v.amount)}
                          </td>
                          <td className={cn("whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink-soft", isVoid && "line-through opacity-60")}>
                            {fmtAmt(v.amount_pkr)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-[0.82rem] text-ink-soft">{v.created_by_email || "-"}</td>
                          <td className="px-4 py-2.5">
                            <Pill tone={isVoid ? "neutral" : "mint"}>{isVoid ? "Void" : "Posted"}</Pill>
                          </td>
                          <td className="px-4 py-2.5">
                            {voidingId === v.id ? (
                              <div className="flex min-w-[16rem] flex-col gap-2">
                                <input
                                  className="field"
                                  placeholder="Reason for voiding"
                                  value={voidReason}
                                  onChange={(e) => setVoidReason(e.target.value)}
                                  autoFocus
                                />
                                <div className="flex gap-2">
                                  <Button variant="ghost" onClick={() => { setVoidingId(null); setVoidReason(""); }}>
                                    Cancel
                                  </Button>
                                  <Button variant="danger" onClick={() => confirmVoid(v)}>
                                    Confirm void
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex justify-end gap-1">
                                <EditOnly>
                                  {!isVoid ? (
                                    <>
                                      <Button
                                        variant="ghost"
                                        className="px-2.5"
                                        title="Edit"
                                        onClick={() => {
                                          setNotice(null);
                                          setForm(formFromVoucher(v));
                                          window.scrollTo({ top: 0, behavior: "smooth" });
                                        }}
                                      >
                                        <Pencil size={15} />
                                      </Button>
                                      <Button variant="ghost" className="px-2.5 text-danger-ink" onClick={() => { setVoidingId(v.id); setVoidReason(""); }}>
                                        Void
                                      </Button>
                                    </>
  ) : (
                                    <Button variant="ghost" className="px-2.5" title="Restore (un-void)" onClick={() => restore(v)}>
                                      <RotateCcw size={15} />
                                    </Button>
                                  )}
                                </EditOnly>
                                <Button variant="ghost" className="px-2.5" title="History" onClick={() => setHistoryFor(v)}>
                                  <History size={15} />
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                          No vouchers match these filters.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </Card>
            {paged.pager}
          </>
        )}
      </div>

      {historyFor && L ? <HistoryDrawer key={historyFor.id} voucher={historyFor} L={L} employeeName={employeeName} onClose={() => setHistoryFor(null)} /> : null}

      {printTable ? <PrintReport title="Voucher list" subtitles={filterSummary} tables={[printTable]} landscape /> : null}
    </>
  );
}

/* ---------- Voucher form ---------- */

function VoucherForm({
  form,
  draft,
  setForm,
  data,
  L,
  saving,
  onSave,
  onCancel,
}: {
  form: FormState;
  draft: FormDraft;
  setForm: (f: FormState | null) => void;
  data: LedgerData;
  L: Lookups;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = form.voucher_type;
  const editing = !!form.id;
  const set = (patch: Partial<FormState>) => setForm({ ...form, ...patch });
  const supplierLocked = !!t && isSupplierType(t);

  const currencies = useMemo(() => {
    const set = new Set<string>(["PKR", ...data.rates.map((r) => r.currency_code)]);
    if (form.currency) set.add(form.currency);
    return [...set];
  }, [data.rates, form.currency]);

  function setCurrency(c: string) {
    set({ currency: c, exchange_rate: c === "PKR" ? "1" : String(rateFor(L, c)) });
  }

  function setSupplier(id: string) {
    const s = data.suppliers.find((x) => x.id === id);
    if (!s) return set({ supplier_id: id });
    set({
      supplier_id: id,
      currency: s.currency,
      exchange_rate: s.currency === "PKR" ? "1" : String(rateFor(L, s.currency)),
    });
  }

  function pickType(type: VoucherType) {
    // Supplier vouchers take the supplier's currency; others start in PKR.
    setForm({ ...form, voucher_type: type, supplier_id: "", currency: "PKR", exchange_rate: "1" });
  }

  const activeSuppliers = data.suppliers.filter((s) => s.is_active || s.id === form.supplier_id);
  const activeBanks = data.banks.filter(
    (b) => b.is_active || b.id === form.bank_account_id || b.id === form.to_bank_account_id,
  );
  const activeCategories = data.categories.filter((c) => c.is_active || c.id === form.expense_category_id);
  const amountNum = Number(form.amount) || 0;
  const rateNum = form.currency === "PKR" ? 1 : Number(form.exchange_rate) || 0;

  const modePicker = (
    label: string,
    mode: PaymentMode | "",
    bankId: string,
    onMode: (m: PaymentMode) => void,
    onBank: (id: string) => void,
  ) => (
    <>
      <Field label={label}>
        <div className="inline-flex gap-1 rounded-full border border-hairline bg-canvas p-1">
          {(["cash", "bank"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onMode(m)}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-[0.85rem] font-medium capitalize transition-colors",
                mode === m ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
              )}
            >
              {m}
            </button>
          ))}
        </div>
      </Field>
      {mode === "bank" ? (
        <Field label="Bank account">
          <select className="field" value={bankId} onChange={(e) => onBank(e.target.value)}>
            <option value="">Choose account…</option>
            {activeBanks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.bank_name ? ` (${b.bank_name})` : ""}
              </option>
            ))}
          </select>
          {activeBanks.length === 0 ? (
            <span className="mt-1 block text-[0.8rem] text-ink-soft">Add a bank account in Settings first.</span>
          ) : null}
        </Field>
      ) : null}
    </>
  );

  return (
    <Card className="mb-6 p-6">
      <SectionHeading
        title={editing ? `Edit voucher ${form.voucher_no ?? ""}` : "New voucher"}
        description={
          editing
            ? "The voucher type cannot be changed. Every edit is kept in the voucher's history."
            : "Pick the voucher type first. The voucher number is assigned when you save."
        }
        action={
          <Button variant="ghost" className="px-2.5" onClick={onCancel} title="Close">
            <X size={18} />
          </Button>
        }
      />

      <DraftBanner draft={draft} />
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {VOUCHER_TYPES.map((vt) => {
          const active = t === vt.value;
          return (
            <button
              key={vt.value}
              type="button"
              disabled={editing && !active}
              onClick={() => !editing && pickType(vt.value)}
              className={cn(
                "rounded-2xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                active ? "border-ink bg-ink text-white" : "border-hairline bg-surface text-ink hover:bg-canvas",
              )}
            >
              <span className={cn("block text-[0.72rem] font-semibold", active ? "text-white/70" : "text-ink-soft")}>{vt.code}</span>
              <span className="block text-[0.88rem] font-medium leading-tight">{vt.label}</span>
            </button>
          );
        })}
      </div>

      {t ? (
        <>
          <p className="mb-4 text-[0.85rem] text-ink-soft">{voucherTypeMeta(t).hint}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Date">
              <input type="date" className="field" value={form.voucher_date} onChange={(e) => set({ voucher_date: e.target.value })} />
            </Field>

            {isSupplierType(t) ? (
              <Field label="Supplier">
                <select className="field" value={form.supplier_id} onChange={(e) => setSupplier(e.target.value)}>
                  <option value="">Choose supplier…</option>
                  {activeSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.currency})
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            {t === "expense" ? (
              <Field label="Expense category">
                <select className="field" value={form.expense_category_id} onChange={(e) => set({ expense_category_id: e.target.value })}>
                  <option value="">Choose category…</option>
                  {activeCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}

            {t === "expense" ? (
              <EmployeePicker
                employees={data.employees}
                value={form.employee_id}
                onChange={(id) => set({ employee_id: id })}
              />
            ) : null}

            {needsMode(t)
              ? modePicker(
                  t === "transfer" ? "From" : t === "receipt" ? "Received into" : "Paid from",
                  form.payment_mode,
                  form.bank_account_id,
                  (m) => set({ payment_mode: m, bank_account_id: m === "cash" ? "" : form.bank_account_id }),
                  (id) => set({ bank_account_id: id }),
                )
              : null}

            {t === "transfer"
              ? modePicker(
                  "To",
                  form.to_mode,
                  form.to_bank_account_id,
                  (m) => set({ to_mode: m, to_bank_account_id: m === "cash" ? "" : form.to_bank_account_id }),
                  (id) => set({ to_bank_account_id: id }),
                )
              : null}

            <Field label="Amount">
              <input
                type="number"
                step="0.01"
                min="0"
                className="field text-right tabular-nums"
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => set({ amount: e.target.value })}
              />
            </Field>

            <Field
              label="Currency"
              hint={supplierLocked ? "Supplier vouchers use the supplier's currency." : undefined}
            >
              <select
                className="field"
                value={form.currency}
                disabled={supplierLocked}
                onChange={(e) => setCurrency(e.target.value)}
              >
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>

            {form.currency !== "PKR" ? (
              <Field label={`Exchange rate (PKR per 1 ${form.currency})`} hint={`PKR equivalent: ${fmtAmt(amountNum * rateNum)}`}>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  className="field text-right tabular-nums"
                  value={form.exchange_rate}
                  onChange={(e) => set({ exchange_rate: e.target.value })}
                />
              </Field>
            ) : null}

            <Field label={t === "purchase_bill" ? "Bill / invoice no." : t === "supplier_payment" ? "Cheque / transaction ref." : "Reference"}>
              <input className="field" value={form.reference_no} onChange={(e) => set({ reference_no: e.target.value })} />
            </Field>

            {t === "purchase_bill" ? (
              <Field label="Due date (optional)">
                <input type="date" className="field" value={form.due_date} onChange={(e) => set({ due_date: e.target.value })} />
              </Field>
            ) : null}

            <div className="sm:col-span-2 lg:col-span-3">
              <Field label="Description">
                <input className="field" value={form.description} onChange={(e) => set({ description: e.target.value })} />
              </Field>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="primary" disabled={saving} onClick={onSave}>
              {saving ? "Saving…" : editing ? "Save changes" : "Save voucher"}
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}

/* ---------- Employee picker (expense vouchers) ---------- */

function EmployeePicker({
  employees,
  value,
  onChange,
}: {
  employees: LedgerData["employees"];
  value: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // Active employees, plus the currently selected one when editing an older voucher.
  const options = employees
    .filter((e) => e.is_active || e.id === value)
    .filter((e) => !q || e.id === value || e.name.toLowerCase().includes(q));
  return (
    <Field label="Employee (optional)" hint="For salary payments — shows on the employee ledger.">
      <div className="flex flex-col gap-2">
        <input
          className="field"
          placeholder="Search employee by name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">No employee</option>
          {options.map((e) => (
            <option key={e.id} value={e.id}>
              #{e.employee_code} {e.name}
              {e.is_active ? "" : " (inactive)"}
            </option>
          ))}
        </select>
      </div>
    </Field>
  );
}

/* ---------- History drawer ---------- */

const FIELD_LABELS: Record<string, string> = {
  voucher_no: "Voucher no.",
  voucher_type: "Type",
  voucher_date: "Date",
  supplier_id: "Supplier",
  expense_category_id: "Category",
  employee_id: "Employee",
  payment_mode: "Mode",
  bank_account_id: "Bank account",
  to_mode: "To mode",
  to_bank_account_id: "To bank account",
  amount: "Amount",
  currency: "Currency",
  exchange_rate: "Exchange rate",
  amount_pkr: "PKR amount",
  description: "Description",
  reference_no: "Reference",
  due_date: "Due date",
  status: "Status",
  void_reason: "Void reason",
  voided_at: "Voided at",
};

const IGNORED_FIELDS = new Set(["id", "created_at", "updated_at"]);

function readable(field: string, value: unknown, L: Lookups, employeeName: Map<string, string>): string {
  if (value === null || value === undefined || value === "") return "—";
  const s = String(value);
  switch (field) {
    case "supplier_id":
      return L.supplier.get(s)?.name ?? s;
    case "bank_account_id":
    case "to_bank_account_id":
      return L.bank.get(s)?.name ?? s;
    case "employee_id":
      return employeeName.get(s) ?? s;
    case "expense_category_id":
      return L.category.get(s)?.name ?? s;
    case "voucher_type":
      return voucherTypeMeta(s as VoucherType).label;
    case "voucher_date":
    case "due_date":
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? dateLabel(s) : s;
    case "voided_at":
      return new Date(s).toLocaleString("en-GB");
    case "amount":
    case "amount_pkr":
      return fmtAmt(Number(value));
    case "payment_mode":
    case "to_mode":
    case "status":
      return s.charAt(0).toUpperCase() + s.slice(1);
    default:
      return s;
  }
}

function HistoryDrawer({
  voucher,
  L,
  employeeName,
  onClose,
}: {
  voucher: LedgerVoucher;
  L: Lookups;
  employeeName: Map<string, string>;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<LedgerAuditEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase
        .from("ledger_audit_log")
        .select("id, voucher_id, action, old_data, new_data, changed_at, user_email")
        .eq("voucher_id", voucher.id)
        .order("changed_at", { ascending: true });
      if (error) setErr(error.message);
      else setEntries((data ?? []) as LedgerAuditEntry[]);
    })();
  }, [voucher.id]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden">
      <button type="button" aria-label="Close history" className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-surface p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[1.15rem] font-semibold text-ink">History · {voucher.voucher_no ?? "—"}</h2>
            <p className="text-[0.85rem] text-ink-soft">{voucherParticulars(voucher, L)}</p>
            <p className="break-words text-[0.85rem] text-ink-soft">By: {voucher.created_by_email || "-"}</p>
            {voucher.status === "void" ? <p className="break-words text-[0.85rem] text-danger-ink">{voidedText(voucher)}</p> : null}
          </div>
          <Button variant="ghost" className="px-2.5" onClick={onClose}>
            <X size={18} />
          </Button>
        </div>
        {err ? <ErrorNote message={err} /> : null}
        {!entries && !err ? <Spinner label="Loading history…" /> : null}
        {entries && entries.length === 0 ? <p className="text-[0.9rem] text-ink-soft">No history recorded.</p> : null}
        <ol className="space-y-4">
          {(entries ?? []).map((e) => {
            const oldD = e.old_data ?? {};
            const newD = e.new_data ?? {};
            const keys = Object.keys(FIELD_LABELS).filter((k) => !IGNORED_FIELDS.has(k));
            const changed = e.old_data
              ? keys.filter((k) => JSON.stringify(oldD[k] ?? null) !== JSON.stringify(newD[k] ?? null) && k in { ...oldD, ...newD })
              : keys.filter((k) => newD[k] !== null && newD[k] !== undefined && newD[k] !== "");
            const action = e.action.toLowerCase();
            const title = action.includes("insert") || action.includes("create")
              ? "Created"
              : newD.status === "void" && oldD.status !== "void"
                ? "Voided"
                : action.includes("update")
                  ? "Edited"
                  : e.action;
            return (
              <li key={e.id} className="rounded-2xl border border-hairline p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[0.92rem] font-semibold text-ink">{title}</span>
                  <span className="text-[0.78rem] text-ink-soft">{new Date(e.changed_at).toLocaleString("en-GB")}</span>
                </div>
                <p className="mb-2 break-all text-[0.78rem] text-ink-soft">By: {e.user_email || "-"}</p>
                <dl className="space-y-1 text-[0.84rem]">
                  {changed.map((k) => (
                    <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-2">
                      <dt className="text-ink-soft">{FIELD_LABELS[k]}</dt>
                      <dd className="text-ink">
                        {e.old_data ? (
                          <>
                            <span className="text-ink-soft line-through">{readable(k, oldD[k], L, employeeName)}</span>
                            {" → "}
                          </>
                        ) : null}
                        {readable(k, newD[k], L, employeeName)}
                      </dd>
                    </div>
                  ))}
                  {changed.length === 0 ? <p className="text-ink-soft">No field changes.</p> : null}
                </dl>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}
