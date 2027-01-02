"use client";

import { useMemo, useState } from "react";
import { Pencil, X } from "lucide-react";
import { EditOnly } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { clearCache } from "@/lib/dataCache";
import { useLedgerData } from "@/lib/ledgersData";
import { dateLabel, fmtAmt, type LedgerBankAccount, type LedgerExpenseCategory } from "@/lib/ledgers";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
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

interface BankForm {
  id: string | null;
  name: string;
  bank_name: string;
  account_number: string;
  currency: string;
  opening_balance: string;
  opening_date: string;
}

const blankBank = (): BankForm => ({
  id: null,
  name: "",
  bank_name: "",
  account_number: "",
  currency: "PKR",
  opening_balance: "",
  opening_date: "",
});

export default function LedgerSettingsPage() {
  const { data, error, setError, loading, reload } = useLedgerData();
  const [notice, setNotice] = useState<string | null>(null);

  const [bank, setBank] = useState<BankForm | null>(null);
  const [savingBank, setSavingBank] = useState(false);

  const draft = useFormDraft("bank-account", bank, setBank, { id: bank?.id, active: !!bank });

  function closeBank() {
    draft.clear();
    setBank(null);
  }

  const [newCat, setNewCat] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const [cash, setCash] = useState<{ balance: string; date: string } | null>(null);
  const [savingCash, setSavingCash] = useState(false);

  const extraCurrency = bank?.currency;
  const currencies = useMemo(() => {
    const set = new Set<string>(["PKR", ...(data?.rates.map((r) => r.currency_code) ?? [])]);
    if (extraCurrency) set.add(extraCurrency);
    return [...set];
  }, [data, extraCurrency]);

  const bankHasVouchers = (id: string | null) =>
    !!id && !!data?.vouchers.some((v) => v.bank_account_id === id || v.to_bank_account_id === id);

  function done(msg: string) {
    setError(null);
    setNotice(msg);
  }

  /* ---- Bank accounts ---- */

  async function saveBank() {
    if (!bank) return;
    if (!bank.name.trim()) {
      setError("Enter the account name.");
      return;
    }
    const ob = bank.opening_balance === "" ? 0 : Number(bank.opening_balance);
    if (!Number.isFinite(ob)) {
      setError("Enter a valid opening balance.");
      return;
    }
    setSavingBank(true);
    const payload = {
      name: bank.name.trim(),
      bank_name: bank.bank_name.trim() || null,
      account_number: bank.account_number.trim() || null,
      currency: bank.currency,
      opening_balance: ob,
      opening_date: bank.opening_date || null,
    };
    const res = bank.id
      ? await supabase.from("ledger_bank_accounts").update(payload).eq("id", bank.id)
      : await supabase.from("ledger_bank_accounts").insert(payload);
    clearCache("ledger_bank_accounts");
    setSavingBank(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    done(bank.id ? `${payload.name} updated.` : `${payload.name} added.`);
    closeBank();
    await reload();
  }

  async function toggleBank(b: LedgerBankAccount) {
    const { error: err } = await supabase.from("ledger_bank_accounts").update({ is_active: !b.is_active }).eq("id", b.id);
    clearCache("ledger_bank_accounts");
    if (err) return setError(err.message);
    done(`${b.name} ${b.is_active ? "deactivated" : "reactivated"}.`);
    await reload();
  }

  /* ---- Expense categories ---- */

  async function addCategory() {
    const name = newCat.trim();
    if (!name) return;
    const maxOrder = Math.max(0, ...(data?.categories.map((c) => c.sort_order) ?? [0]));
    const { error: err } = await supabase.from("ledger_expense_categories").insert({ name, sort_order: maxOrder + 1 });
    clearCache("ledger_expense_categories");
    if (err) return setError(err.message);
    setNewCat("");
    done(`Category "${name}" added.`);
    await reload();
  }

  async function renameCategory() {
    if (!renaming) return;
    const name = renaming.name.trim();
    if (!name) return setError("Category name cannot be empty.");
    const { error: err } = await supabase.from("ledger_expense_categories").update({ name }).eq("id", renaming.id);
    clearCache("ledger_expense_categories");
    if (err) return setError(err.message);
    setRenaming(null);
    done(`Category renamed to "${name}".`);
    await reload();
  }

  async function toggleCategory(c: LedgerExpenseCategory) {
    const { error: err } = await supabase
      .from("ledger_expense_categories")
      .update({ is_active: !c.is_active })
      .eq("id", c.id);
    clearCache("ledger_expense_categories");
    if (err) return setError(err.message);
    done(`"${c.name}" ${c.is_active ? "deactivated" : "reactivated"}.`);
    await reload();
  }

  /* ---- Cash opening ---- */

  async function saveCash() {
    if (!cash) return;
    const bal = cash.balance === "" ? 0 : Number(cash.balance);
    if (!Number.isFinite(bal)) return setError("Enter a valid cash opening balance.");
    setSavingCash(true);
    const { error: err } = await supabase
      .from("ledger_settings")
      .update({ cash_opening_balance: bal, cash_opening_date: cash.date || null })
      .eq("id", 1);
    clearCache("ledger_settings");
    setSavingCash(false);
    if (err) return setError(err.message);
    setCash(null);
    done("Cash opening balance saved.");
    await reload();
  }

  const setB = (patch: Partial<BankForm>) => bank && setBank({ ...bank, ...patch });

  return (
    <div>
      <PageHeader title="Ledger settings" description="Bank accounts, expense categories and the cash opening balance." />
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      {loading || !data ? (
        error ? null : <Spinner label="Loading settings…" />
      ) : (
        <div className="space-y-8">
          {/* Cash */}
          <Card className="p-6">
            <SectionHeading
              title="Cash opening balance"
              description="The cash in hand when you started keeping the cash book here."
              action={
                !cash ? (
                  <EditOnly>
                    <Button
                      onClick={() =>
                        setCash({
                          balance: data.settings?.cash_opening_balance ? String(data.settings.cash_opening_balance) : "",
                          date: data.settings?.cash_opening_date ?? "",
                        })
                      }
                    >
                      Edit
                    </Button>
                  </EditOnly>
                ) : null
              }
            />
            {cash ? (
              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[12rem] max-w-[16rem] flex-1">
                  <Field label="Opening balance (PKR)">
                    <input
                      type="number"
                      step="0.01"
                      className="field text-right tabular-nums"
                      value={cash.balance}
                      onChange={(e) => setCash({ ...cash, balance: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="min-w-[12rem] max-w-[16rem] flex-1">
                  <Field label="As of date">
                    <input type="date" className="field" value={cash.date} onChange={(e) => setCash({ ...cash, date: e.target.value })} />
                  </Field>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setCash(null)}>
                    Cancel
                  </Button>
                  <Button variant="primary" disabled={savingCash} onClick={saveCash}>
                    {savingCash ? "Saving…" : "Save"}
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-[1.05rem] font-semibold tabular-nums text-ink">
                PKR {fmtAmt(data.settings?.cash_opening_balance ?? 0)}
                <span className="ml-2 text-[0.85rem] font-normal text-ink-soft">
                  {data.settings?.cash_opening_date ? `as of ${dateLabel(data.settings.cash_opening_date)}` : "no date set"}
                </span>
              </p>
            )}
          </Card>

          {/* Banks */}
          <div>
            <SectionHeading
              title="Bank accounts"
              description="Accounts are never deleted — deactivate one you no longer use."
              action={
                !bank ? (
                  <EditOnly>
                    <Button variant="primary" onClick={() => setBank(blankBank())}>
                      Add bank account
                    </Button>
                  </EditOnly>
                ) : null
              }
            />
            {bank ? (
              <Card className="mb-5 p-6">
                <SectionHeading
                  title={bank.id ? `Edit ${bank.name || "account"}` : "New bank account"}
                  action={
                    <Button variant="ghost" className="px-2.5" onClick={closeBank} title="Close">
                      <X size={18} />
                    </Button>
                  }
                />
                <DraftBanner draft={draft} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <Field label="Account name" hint="Short name shown in vouchers, e.g. MCB Current">
                    <input className="field" value={bank.name} onChange={(e) => setB({ name: e.target.value })} />
                  </Field>
                  <Field label="Bank">
                    <input className="field" value={bank.bank_name} onChange={(e) => setB({ bank_name: e.target.value })} />
                  </Field>
                  <Field label="Account number">
                    <input className="field" value={bank.account_number} onChange={(e) => setB({ account_number: e.target.value })} />
                  </Field>
                  <Field label="Currency" hint={bankHasVouchers(bank.id) ? "Locked — this account already has vouchers." : undefined}>
                    <select
                      className="field"
                      value={bank.currency}
                      disabled={bankHasVouchers(bank.id)}
                      onChange={(e) => setB({ currency: e.target.value })}
                    >
                      {currencies.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={`Opening balance (${bank.currency})`}>
                    <input
                      type="number"
                      step="0.01"
                      className="field text-right tabular-nums"
                      placeholder="0.00"
                      value={bank.opening_balance}
                      onChange={(e) => setB({ opening_balance: e.target.value })}
                    />
                  </Field>
                  <Field label="Opening date">
                    <input type="date" className="field" value={bank.opening_date} onChange={(e) => setB({ opening_date: e.target.value })} />
                  </Field>
                </div>
                <div className="mt-5 flex justify-end gap-2">
                  <Button variant="ghost" onClick={closeBank}>
                    Cancel
                  </Button>
                  <Button variant="primary" disabled={savingBank} onClick={saveBank}>
                    {savingBank ? "Saving…" : bank.id ? "Save changes" : "Add account"}
                  </Button>
                </div>
              </Card>
            ) : null}
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.9rem]">
                  <thead>
                    <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                      <th className="px-4 py-3 font-medium">Account</th>
                      <th className="px-4 py-3 font-medium">Bank</th>
                      <th className="px-4 py-3 font-medium">Account no.</th>
                      <th className="px-4 py-3 text-right font-medium">Opening</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.banks.map((b) => (
                      <tr key={b.id} className="border-b border-hairline last:border-0">
                        <td className={cn("px-4 py-2.5 font-medium text-ink", !b.is_active && "opacity-55")}>{b.name}</td>
                        <td className="px-4 py-2.5 text-ink-soft">{b.bank_name || "—"}</td>
                        <td className="px-4 py-2.5 text-ink-soft">{b.account_number || "—"}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink">
                          {b.currency} {fmtAmt(b.opening_balance)}
                          {b.opening_date ? <span className="block text-[0.75rem] text-ink-soft">{dateLabel(b.opening_date)}</span> : null}
                        </td>
                        <td className="px-4 py-2.5">
                          <Pill tone={b.is_active ? "mint" : "neutral"}>{b.is_active ? "Active" : "Inactive"}</Pill>
                        </td>
                        <td className="px-4 py-2.5">
                          <EditOnly>
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                className="px-2.5"
                                title="Edit"
                                onClick={() =>
                                  setBank({
                                    id: b.id,
                                    name: b.name,
                                    bank_name: b.bank_name ?? "",
                                    account_number: b.account_number ?? "",
                                    currency: b.currency,
                                    opening_balance: b.opening_balance ? String(b.opening_balance) : "",
                                    opening_date: b.opening_date ?? "",
                                  })
                                }
                              >
                                <Pencil size={15} />
                              </Button>
                              <Button variant="ghost" className="whitespace-nowrap px-2.5" onClick={() => toggleBank(b)}>
                                {b.is_active ? "Deactivate" : "Reactivate"}
                              </Button>
                            </div>
                          </EditOnly>
                        </td>
                      </tr>
                    ))}
                    {data.banks.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                          No bank accounts yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          {/* Categories */}
          <div>
            <SectionHeading title="Expense categories" description="Rename or deactivate. Deactivated categories stay on past vouchers." />
            <Card className="p-6">
              <EditOnly>
                <div className="mb-5 flex flex-wrap gap-2">
                  <input
                    className="field max-w-[18rem]"
                    placeholder="New category name"
                    value={newCat}
                    onChange={(e) => setNewCat(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void addCategory();
                    }}
                  />
                  <Button variant="primary" disabled={!newCat.trim()} onClick={addCategory}>
                    Add category
                  </Button>
                </div>
              </EditOnly>
              <ul className="divide-y divide-hairline">
                {data.categories.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    {renaming?.id === c.id ? (
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <input
                          className="field max-w-[18rem]"
                          value={renaming.name}
                          autoFocus
                          onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void renameCategory();
                          }}
                        />
                        <Button variant="ghost" onClick={() => setRenaming(null)}>
                          Cancel
                        </Button>
                        <Button variant="primary" onClick={renameCategory}>
                          Save
                        </Button>
                      </div>
                    ) : (
                      <>
                        <span className={cn("text-[0.95rem] font-medium text-ink", !c.is_active && "opacity-55")}>
                          {c.name}
                          {!c.is_active ? <span className="ml-2 text-[0.78rem] font-normal text-ink-soft">inactive</span> : null}
                        </span>
                        <EditOnly>
                          <div className="flex gap-1">
                            <Button variant="ghost" className="px-2.5" onClick={() => setRenaming({ id: c.id, name: c.name })}>
                              Rename
                            </Button>
                            <Button variant="ghost" className="px-2.5" onClick={() => toggleCategory(c)}>
                              {c.is_active ? "Deactivate" : "Reactivate"}
                            </Button>
                          </div>
                        </EditOnly>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
