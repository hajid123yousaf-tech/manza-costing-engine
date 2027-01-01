"use client";

import Link from "next/link";
import { useMemo } from "react";
import {
  Banknote,
  BookOpen,
  Building2,
  FileText,
  Landmark,
  Receipt,
  Settings,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { AddOrEdit } from "@/lib/auth";
import { useLedgerData } from "@/lib/ledgersData";
import {
  bankBalance,
  cashBalance,
  dateLabel,
  fmtAmt,
  fmtBal,
  inPeriod,
  periodFor,
  rateFor,
  supplierBalance,
  voucherParticulars,
  voucherTypeMeta,
} from "@/lib/ledgers";
import {
  ButtonLink,
  Card,
  EntryCard,
  ErrorNote,
  KpiCard,
  PageHeader,
  SectionHeading,
  Spinner,
  cn,
} from "@/components/ui";

/** Ledger amounts are long ("1,234,567.00 Cr") — shrink so they fit a two-column mobile grid. */
function KpiValue({ text }: { text: string }) {
  return <span className="block break-words text-[1.25rem] tabular-nums sm:text-[1.5rem]">{text}</span>;
}

export default function LedgersDashboard() {
  const { data, lookups: L, error, loading } = useLedgerData();

  const summary = useMemo(() => {
    if (!data || !L) return null;
    const suppliers = data.suppliers.map((s) => ({ s, ...supplierBalance(s, data.vouchers, L) }));
    // Payable = suppliers we owe (Cr balance); Dr balances are advances, not netted in.
    const payablePkr = suppliers.reduce((sum, x) => sum + (x.pkr < 0 ? -x.pkr : 0), 0);
    const top = suppliers
      .filter((x) => x.pkr < 0)
      .sort((a, b) => a.pkr - b.pkr)
      .slice(0, 5);
    const banks = data.banks.map((b) => ({ b, balance: bankBalance(b, data.vouchers, L) }));
    const bankTotalPkr = banks.reduce((sum, x) => sum + x.balance * rateFor(L, x.b.currency), 0);
    const month = periodFor("this_month");
    const monthExpenses = data.vouchers
      .filter((v) => v.status === "posted" && v.voucher_type === "expense" && inPeriod(v.voucher_date, month))
      .reduce((sum, v) => sum + v.amount_pkr, 0);
    const recent = [...data.vouchers].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 10);
    return {
      payablePkr,
      top,
      banks,
      bankTotalPkr,
      cash: cashBalance(data.settings, data.vouchers, L),
      monthExpenses,
      recent,
    };
  }, [data, L]);

  return (
    <div>
      <PageHeader title="Ledgers" description="Supplier payables, cash, bank and expense books in one place.">
        <AddOrEdit>
          <ButtonLink href="/ledgers/vouchers" variant="primary">
            New voucher
          </ButtonLink>
        </AddOrEdit>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}

      {loading || !summary || !L ? (
        error ? null : <Spinner label="Loading ledgers…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
            <KpiCard family="peach" icon={Truck} label="Payable to suppliers (PKR)" value={<KpiValue text={fmtAmt(summary.payablePkr)} />} />
            <KpiCard family="mint" icon={Wallet} label="Cash balance (PKR)" value={<KpiValue text={fmtBal(summary.cash)} />} />
            <KpiCard family="lavender" icon={Landmark} label="Bank balance (PKR)" value={<KpiValue text={fmtBal(summary.bankTotalPkr)} />} />
            <KpiCard family="peach" icon={Receipt} label="Expenses this month (PKR)" value={<KpiValue text={fmtAmt(summary.monthExpenses)} />} />
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card className="p-6">
              <SectionHeading title="Bank balances" />
              {summary.banks.length === 0 ? (
                <p className="text-[0.9rem] text-ink-soft">
                  No bank accounts yet. Add them in{" "}
                  <Link href="/ledgers/settings" className="font-medium text-ink underline">
                    Settings
                  </Link>
                  .
                </p>
              ) : (
                <ul className="divide-y divide-hairline">
                  {summary.banks.map(({ b, balance }) => (
                    <li key={b.id} className="flex items-center justify-between gap-4 py-2.5">
                      <Link
                        href={`/ledgers/bank-book?account=${b.id}`}
                        className={cn("min-w-0 truncate text-[0.95rem] font-medium text-ink hover:underline", !b.is_active && "opacity-55")}
                      >
                        {b.name}
                        {b.bank_name ? <span className="ml-1.5 text-[0.8rem] font-normal text-ink-soft">{b.bank_name}</span> : null}
                      </Link>
                      <span className="shrink-0 tabular-nums text-[0.95rem] font-semibold text-ink">
                        {b.currency} {fmtBal(balance)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-6">
              <SectionHeading title="Top suppliers by amount owed" />
              {summary.top.length === 0 ? (
                <p className="text-[0.9rem] text-ink-soft">Nothing owed to suppliers.</p>
              ) : (
                <ul className="divide-y divide-hairline">
                  {summary.top.map(({ s, balance, pkr }) => (
                    <li key={s.id} className="flex items-center justify-between gap-4 py-2.5">
                      <Link href={`/ledgers/suppliers/${s.id}`} className="min-w-0 truncate text-[0.95rem] font-medium text-ink hover:underline">
                        {s.name}
                      </Link>
                      <span className="shrink-0 text-right tabular-nums">
                        <span className="block text-[0.95rem] font-semibold text-ink">
                          {s.currency} {fmtBal(balance)}
                        </span>
                        {s.currency !== "PKR" ? (
                          <span className="block text-[0.78rem] text-ink-soft">PKR {fmtBal(pkr)}</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="mt-8">
            <SectionHeading
              title="Recent vouchers"
              action={
                <ButtonLink href="/ledgers/vouchers" variant="ghost">
                  View all
                </ButtonLink>
              }
            />
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.9rem]">
                  <thead>
                    <tr className="border-b border-hairline text-[0.78rem] font-medium text-ink-soft">
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Voucher No</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Particulars</th>
                      <th className="px-4 py-3 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.recent.map((v) => (
                      <tr
                        key={v.id}
                        className={cn("border-b border-hairline last:border-0", v.status === "void" && "text-ink-soft line-through opacity-60")}
                      >
                        <td className="whitespace-nowrap px-4 py-2 text-ink-soft">{dateLabel(v.voucher_date)}</td>
                        <td className="whitespace-nowrap px-4 py-2 font-medium text-ink">{v.voucher_no ?? "—"}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-ink-soft">{voucherTypeMeta(v.voucher_type).label}</td>
                        <td className="px-4 py-2 text-ink">{voucherParticulars(v, L)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums font-medium text-ink">
                          {v.currency} {fmtAmt(v.amount)}
                        </td>
                      </tr>
                    ))}
                    {summary.recent.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                          No vouchers yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2">
            <EntryCard href="/ledgers/vouchers" icon={FileText} title="Vouchers" description="Post bills, payments, debit notes, expenses, receipts and transfers." />
            <EntryCard href="/ledgers/suppliers" icon={Building2} title="Suppliers" description="Supplier balances, ledgers, statements and ageing." />
            <EntryCard href="/ledgers/expenses" icon={Receipt} title="Expenses" description="Expense ledger by category with monthly summary." />
            <EntryCard href="/ledgers/cash-book" icon={Banknote} title="Cash book" description="All cash receipts and payments with running balance." />
            <EntryCard href="/ledgers/bank-book" icon={Landmark} title="Bank book" description="Receipts and payments for each bank account." />
            <EntryCard href="/ledgers/employees" icon={Users} title="Employee ledger" description="Salary payable and advances, read from Attendance & Salary." />
            <EntryCard href="/ledgers/settings" icon={Settings} title="Settings" description="Bank accounts, expense categories and cash opening balance." />
            <EntryCard href="/ledgers/suppliers" icon={BookOpen} title="Supplier ageing" description="Outstanding bills by 0–30, 31–60, 61–90 and 90+ days." />
          </div>
        </>
      )}
    </div>
  );
}
