"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Pencil, X } from "lucide-react";
import { EditOnly } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { clearCache } from "@/lib/dataCache";
import { useLedgerData } from "@/lib/ledgersData";
import { downloadReportExcel } from "@/lib/ledgersExcel";
import {
  ageingModeLabel,
  ageingTable,
  dateLabel,
  fmtBal,
  supplierAgeing,
  supplierBalance,
  todayIso,
  type AgeingMode,
  type BalanceSide,
  type LedgerSupplier,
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
import { AgeFromToggle, ExportButtons, PrintReport, ReportTableView } from "@/components/ledgers/LedgerUI";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { usePagedRows } from "@/components/usePagedRows";

interface SupplierForm {
  id: string | null;
  name: string;
  contact_person: string;
  phone: string;
  address: string;
  ntn: string;
  category: string;
  currency: string;
  opening_balance: string;
  opening_balance_side: BalanceSide;
  opening_date: string;
  notes: string;
}

function blank(): SupplierForm {
  return {
    id: null,
    name: "",
    contact_person: "",
    phone: "",
    address: "",
    ntn: "",
    category: "",
    currency: "PKR",
    opening_balance: "",
    opening_balance_side: "cr",
    opening_date: "",
    notes: "",
  };
}

function fromSupplier(s: LedgerSupplier): SupplierForm {
  return {
    id: s.id,
    name: s.name,
    contact_person: s.contact_person ?? "",
    phone: s.phone ?? "",
    address: s.address ?? "",
    ntn: s.ntn ?? "",
    category: s.category ?? "",
    currency: s.currency,
    opening_balance: s.opening_balance ? String(s.opening_balance) : "",
    opening_balance_side: s.opening_balance_side,
    opening_date: s.opening_date ?? "",
    notes: s.notes ?? "",
  };
}

export default function SuppliersPage() {
  const { data, lookups: L, error, setError, loading, reload } = useLedgerData();
  const [form, setForm] = useState<SupplierForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState("");
  const [ageMode, setAgeMode] = useState<AgeingMode>("bill");

  const draft = useFormDraft("supplier", form, setForm, { id: form?.id, active: !!form });

  function closeForm() {
    draft.clear();
    setForm(null);
  }

  const rows = useMemo(() => {
    if (!data || !L) return [];
    const q = search.trim().toLowerCase();
    return data.suppliers
      .filter((s) => showInactive || s.is_active)
      .filter((s) => !q || s.name.toLowerCase().includes(q) || (s.category ?? "").toLowerCase().includes(q))
      .map((s) => ({ s, ...supplierBalance(s, data.vouchers, L) }));
  }, [data, L, showInactive, search]);
  const paged = usePagedRows(rows, `${showInactive}|${search}`);
  /** The PKR equivalent only says something for foreign-currency suppliers. */
  const hasForeign = rows.some(({ s }) => s.currency !== "PKR");

  const ageing = useMemo(() => {
    if (!data || !L) return null;
    const asOf = todayIso();
    const list = data.suppliers
      .map((s) => supplierAgeing(s, data.vouchers, L, asOf, ageMode))
      .filter((a) => a.total > 0 || a.advance > 0);
    return { asOf, table: ageingTable(list, { mode: ageMode }), modeLabel: ageingModeLabel(ageMode) };
  }, [data, L, ageMode]);

  const supplierHasVouchers = (id: string | null) => !!id && !!data?.vouchers.some((v) => v.supplier_id === id);

  const extraCurrency = form?.currency;
  const currencies = useMemo(() => {
    const set = new Set<string>(["PKR", ...(data?.rates.map((r) => r.currency_code) ?? [])]);
    if (extraCurrency) set.add(extraCurrency);
    return [...set];
  }, [data, extraCurrency]);

  async function save() {
    if (!form) return;
    if (!form.name.trim()) {
      setError("Enter the supplier name.");
      return;
    }
    const ob = form.opening_balance === "" ? 0 : Number(form.opening_balance);
    if (!Number.isFinite(ob) || ob < 0) {
      setError("Opening balance must be zero or more. Use the Dr / Cr choice for its side.");
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name.trim(),
      contact_person: form.contact_person.trim() || null,
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      ntn: form.ntn.trim() || null,
      category: form.category.trim() || null,
      currency: form.currency,
      opening_balance: ob,
      opening_balance_side: form.opening_balance_side,
      opening_date: form.opening_date || null,
      notes: form.notes.trim() || null,
    };
    const res = form.id
      ? await supabase.from("ledger_suppliers").update(payload).eq("id", form.id)
      : await supabase.from("ledger_suppliers").insert(payload);
    clearCache("ledger_suppliers");
    setSaving(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    setNotice(form.id ? `${payload.name} updated.` : `${payload.name} added.`);
    closeForm();
    await reload();
  }

  async function setActive(s: LedgerSupplier, active: boolean) {
    setError(null);
    const { error: err } = await supabase.from("ledger_suppliers").update({ is_active: active }).eq("id", s.id);
    clearCache("ledger_suppliers");
    if (err) {
      setError(err.message);
      return;
    }
    setNotice(`${s.name} ${active ? "reactivated" : "deactivated"}.`);
    await reload();
  }

  const set = (patch: Partial<SupplierForm>) => form && setForm({ ...form, ...patch });

  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Suppliers" description="Who we buy from, what we owe them, and how old it is.">
          <EditOnly>
            {!form ? (
              <Button variant="primary" onClick={() => { setNotice(null); setForm(blank()); }}>
                Add supplier
              </Button>
            ) : null}
          </EditOnly>
        </PageHeader>

        {error ? <ErrorNote message={error} /> : null}
        {notice ? <SuccessNote message={notice} /> : null}

        {loading || !data || !L ? (
          error ? null : <Spinner label="Loading suppliers…" />
        ) : (
          <>
            {form ? (
              <Card className="mb-6 p-6">
                <SectionHeading
                  title={form.id ? `Edit ${form.name || "supplier"}` : "New supplier"}
                  action={
                    <Button variant="ghost" className="px-2.5" onClick={closeForm} title="Close">
                      <X size={18} />
                    </Button>
                  }
                />
                <DraftBanner draft={draft} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Name">
                    <input className="field" value={form.name} onChange={(e) => set({ name: e.target.value })} />
                  </Field>
                  <Field label="Contact person">
                    <input className="field" value={form.contact_person} onChange={(e) => set({ contact_person: e.target.value })} />
                  </Field>
                  <Field label="Phone">
                    <input className="field" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
                  </Field>
                  <Field label="Category" hint="e.g. Yarn, Dyes, Packaging">
                    <input className="field" value={form.category} onChange={(e) => set({ category: e.target.value })} />
                  </Field>
                  <Field label="NTN">
                    <input className="field" value={form.ntn} onChange={(e) => set({ ntn: e.target.value })} />
                  </Field>
                  <Field
                    label="Currency"
                    hint={supplierHasVouchers(form.id) ? "Locked — this supplier already has vouchers." : undefined}
                  >
                    <select
                      className="field"
                      value={form.currency}
                      disabled={supplierHasVouchers(form.id)}
                      onChange={(e) => set({ currency: e.target.value })}
                    >
                      {currencies.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <Field label="Address">
                      <input className="field" value={form.address} onChange={(e) => set({ address: e.target.value })} />
                    </Field>
                  </div>
                  <Field label={`Opening balance (${form.currency})`}>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="field text-right tabular-nums"
                      placeholder="0.00"
                      value={form.opening_balance}
                      onChange={(e) => set({ opening_balance: e.target.value })}
                    />
                  </Field>
                  <Field label="Opening balance side">
                    <div className="inline-flex gap-1 rounded-full border border-hairline bg-canvas p-1">
                      {([
                        { v: "cr", label: "Cr · we owe them" },
                        { v: "dr", label: "Dr · they owe us" },
                      ] as const).map((o) => (
                        <button
                          key={o.v}
                          type="button"
                          onClick={() => set({ opening_balance_side: o.v })}
                          className={cn(
                            "rounded-full px-3 py-1.5 text-[0.82rem] font-medium transition-colors",
                            form.opening_balance_side === o.v ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
                          )}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </Field>
                  <Field label="Opening date">
                    <input type="date" className="field" value={form.opening_date} onChange={(e) => set({ opening_date: e.target.value })} />
                  </Field>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <Field label="Notes">
                      <input className="field" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                    </Field>
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" onClick={closeForm}>
                    Cancel
                  </Button>
                  <Button variant="primary" disabled={saving} onClick={save}>
                    {saving ? "Saving…" : form.id ? "Save changes" : "Add supplier"}
                  </Button>
                </div>
              </Card>
            ) : null}

            <SectionHeading
              title="All suppliers"
              action={
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    className="field max-w-[14rem]"
                    placeholder="Search name or category"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <label className="flex items-center gap-2 text-[0.85rem] text-ink-soft">
                    <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                    Show inactive
                  </label>
                </div>
              }
            />
            <div className="mb-8">
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.9rem]">
                  <thead>
                    <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                      <th className="px-2.5 py-3 font-medium">Supplier</th>
                      <th className="px-2.5 py-3 font-medium">Category</th>
                      <th className="px-2.5 py-3 font-medium">Phone</th>
                      <th className="px-2.5 py-3 text-right font-medium">Balance</th>
                      {hasForeign ? <th className="whitespace-nowrap px-2.5 py-3 text-right font-medium">PKR equiv.</th> : null}
                      <th className="px-2.5 py-3 font-medium">Status</th>
                      <th className="px-2.5 py-3 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {paged.rows.map(({ s, balance, pkr }) => (
                      <tr key={s.id} className="border-b border-hairline last:border-0">
                        <td className="px-2.5 py-2.5">
                          <Link href={`/ledgers/suppliers/${s.id}`} className={cn("font-medium text-ink hover:underline", !s.is_active && "opacity-55")}>
                            {s.name}
                          </Link>
                          {s.contact_person ? <span className="block text-[0.78rem] text-ink-soft">{s.contact_person}</span> : null}
                        </td>
                        <td className="px-2.5 py-2.5 text-ink-soft">{s.category || "—"}</td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-ink-soft">{s.phone || "—"}</td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums font-semibold text-ink">
                          {s.currency} {fmtBal(balance)}
                        </td>
                        {hasForeign ? (
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums text-ink-soft">
                            {s.currency === "PKR" ? "—" : fmtBal(pkr)}
                          </td>
                        ) : null}
                        <td className="px-2.5 py-2.5">
                          <Pill tone={s.is_active ? "mint" : "neutral"}>{s.is_active ? "Active" : "Inactive"}</Pill>
                        </td>
                        <td className="px-2.5 py-2.5">
                          <EditOnly>
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                className="px-2.5"
                                title="Edit"
                                onClick={() => {
                                  setNotice(null);
                                  setForm(fromSupplier(s));
                                  window.scrollTo({ top: 0, behavior: "smooth" });
                                }}
                              >
                                <Pencil size={15} />
                              </Button>
                              <Button variant="ghost" className="whitespace-nowrap px-2.5" onClick={() => setActive(s, !s.is_active)}>
                                {s.is_active ? "Deactivate" : "Reactivate"}
                              </Button>
                            </div>
                          </EditOnly>
                        </td>
                      </tr>
                    ))}
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={hasForeign ? 7 : 6} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                          No suppliers yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </Card>
            {paged.pager}
            </div>

            {ageing ? (
              <>
                <SectionHeading
                  title="Supplier ageing"
                  description={`Outstanding bills as of ${dateLabel(ageing.asOf)} · ${ageing.modeLabel} — payments and debit notes are applied to the oldest bills first. Amounts in each supplier's currency.`}
                  action={
                    <ExportButtons
                      onPrint={() => window.print()}
                      onExcel={() =>
                        downloadReportExcel(`Supplier ageing ${ageing.asOf}`, [
                          {
                            name: "Ageing",
                            subtitles: ["Supplier ageing report", `As of ${dateLabel(ageing.asOf)} · ${ageing.modeLabel}`],
                            tables: [ageing.table],
                          },
                        ])
                      }
                    />
                  }
                />
                <div className="mb-4">
                  <AgeFromToggle mode={ageMode} onChange={setAgeMode} />
                </div>
                <ReportTableView table={ageing.table} emptyText="No outstanding supplier balances." />
              </>
            ) : null}
          </>
        )}
      </div>
      {ageing ? (
        <PrintReport
          title="Supplier ageing report"
          subtitles={[`As of ${dateLabel(ageing.asOf)}`, ageing.modeLabel, "Amounts in each supplier's currency"]}
          tables={[ageing.table]}
        />
      ) : null}
    </>
  );
}
