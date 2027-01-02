"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { rowsOf } from "@/lib/dataCache";
import { fmtAmt } from "@/lib/ledgers";
import {
  CURRENCIES,
  PARTY_COLUMNS,
  PARTY_TYPES,
  PAYMENT_TERMS,
  clearParties,
  daysText,
  errorText,
  stageLabel,
  type PartyType,
  type PaymentInfo,
  type TradeParty,
} from "@/lib/trade";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Dialog } from "@/components/inventory/InventoryUI";
import { Button, ErrorNote, Field, cn } from "@/components/ui";

const SECTIONS = [
  { href: "/trade", label: "Overview" },
  { href: "/trade/exports", label: "Exports" },
  { href: "/trade/imports", label: "Imports" },
  { href: "/trade/parties", label: "Parties" },
];

export function TradeSubNav() {
  const pathname = usePathname() || "/trade";
  return (
    <nav className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-1 rounded-full border border-hairline bg-surface p-1">
        {SECTIONS.map((s) => (
          <li key={s.href}>
            <Link
              href={s.href}
              className={cn(
                "block whitespace-nowrap rounded-full px-3.5 py-1.5 text-[0.85rem] font-medium transition-colors",
                pathname === s.href ? "bg-lime text-ink" : "text-ink-soft hover:bg-canvas hover:text-ink",
              )}
            >
              {s.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ---------- Badges ---------- */

const BADGE = "inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[0.78rem] font-medium";
const GREY = "border-hairline bg-canvas text-ink-soft";
const RED = "border-danger-line bg-[#fdf2f2] text-danger-ink";
const GREEN = "border-[#bbe7cf] bg-[#effaf3] text-[#15803d]";

export function PaymentBadge({ info }: { info: PaymentInfo }) {
  switch (info.state) {
    case "overdue":
      return <span className={cn(BADGE, RED)}>Overdue {daysText(-(info.daysLeft ?? 0))}</span>;
    case "paid":
      return <span className={cn(BADGE, GREEN)}>Paid</span>;
    case "partial":
      return <span className={cn(BADGE, "border-transparent bg-draft-bg text-draft-ink")}>Partial</span>;
    case "unpaid":
      return <span className={cn(BADGE, GREY)}>Unpaid</span>;
    default:
      return <>-</>;
  }
}

/** Next to a due date that was typed by hand. */
export function ExtendedBadge() {
  return <span className={cn(BADGE, "border-transparent bg-draft-bg text-draft-ink")}>Extended</span>;
}

export function StageBadge({ stage }: { stage: string }) {
  const tone = stage === "shipped" ? "border-transparent bg-lavender text-ink" : stage === "closed" ? GREEN : GREY;
  return <span className={cn(BADGE, tone)}>{stageLabel(stage)}</span>;
}

export const money = (currency: string, amount: number) => `${currency} ${fmtAmt(amount)}`;

/** A message under a field that needs a correction. */
export function Problem({ text }: { text?: string }) {
  return text ? <span className="mt-1 block text-[0.8rem] font-medium text-danger-ink">{text}</span> : null;
}

/** Label and value pairs. */
export function Details({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-[0.9rem] sm:grid-cols-2 lg:grid-cols-4">
      {items.map((d) => (
        <div key={d.label} className="min-w-0">
          <dt className="text-[0.78rem] text-ink-soft">{d.label}</dt>
          <dd className="whitespace-pre-line break-words text-ink">{d.value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Asks before something happens. `onConfirm` returns an error message, or null when it worked and closed the dialog. */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const err = await onConfirm();
    setBusy(false);
    setError(err);
  }

  return (
    <Dialog title={title} onClose={onClose}>
      {error ? <ErrorNote message={error} /> : null}
      <p className="text-[0.9rem] text-ink">{text}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={() => void confirm()}>
          {busy ? "Working…" : confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------- Party form ---------- */

export function PartyDialog({
  party,
  defaultType = "customer",
  onSaved,
  onClose,
}: {
  /** Omit to add a new party. */
  party?: TradeParty;
  defaultType?: PartyType;
  onSaved: (party: TradeParty) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState({
    name: party?.name ?? "",
    party_type: party?.party_type ?? defaultType,
    country: party?.country ?? "",
    city: party?.city ?? "",
    address: party?.address ?? "",
    contact_person: party?.contact_person ?? "",
    phone: party?.phone ?? "",
    email: party?.email ?? "",
    tax_id: party?.tax_id ?? "",
    default_currency: party?.default_currency ?? "USD",
    default_terms: party?.default_terms ?? "",
    notes: party?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const draft = useFormDraft("party", form, setForm, { id: party?.id });

  function close() {
    draft.clear();
    onClose();
  }

  async function save() {
    if (!form.name.trim()) return setError("Enter the party name.");
    setBusy(true);
    setError(null);
    const { party_type, default_currency, ...texts } = form;
    const row = {
      ...Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.trim() || null])),
      party_type,
      default_currency,
    };
    try {
      const saved = await rowsOf<TradeParty>(
        party
          ? supabase.from("trade_parties").update(row).eq("id", party.id).select()
          : supabase.from("trade_parties").insert(row).select(PARTY_COLUMNS),
      );
      clearParties();
      if (!saved[0]) throw new Error("The party could not be changed");
      draft.clear();
      onSaved(saved[0]);
    } catch (e) {
      setBusy(false);
      setError(errorText(e, "The party could not be saved"));
    }
  }

  const input = (key: Exclude<keyof typeof form, "party_type">, label: string) => (
    <Field label={label}>
      <input className="field" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  const terms = PAYMENT_TERMS.map((t) => t.label);

  return (
    <Dialog title={party ? "Edit party" : "New party"} onClose={close}>
      <DraftBanner draft={draft} />
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">{input("name", "Name")}</div>
        <Field label="Type">
          <select className="field" value={form.party_type} onChange={(e) => set({ party_type: e.target.value as PartyType })}>
            {PARTY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        {input("tax_id", "Tax ID")}
        {input("country", "Country")}
        {input("city", "City")}
        <div className="sm:col-span-2">
          <Field label="Address">
            <textarea className="field" rows={2} value={form.address} onChange={(e) => set({ address: e.target.value })} />
          </Field>
        </div>
        {input("contact_person", "Contact person")}
        {input("phone", "Phone")}
        <div className="sm:col-span-2">{input("email", "Email")}</div>
        <Field label="Default currency">
          <select className="field" value={form.default_currency} onChange={(e) => set({ default_currency: e.target.value })}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Default payment terms">
          <select className="field" value={form.default_terms} onChange={(e) => set({ default_terms: e.target.value })}>
            <option value="">None</option>
            {(!form.default_terms || terms.includes(form.default_terms) ? terms : [form.default_terms, ...terms]).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="Notes">
            <textarea className="field" rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : party ? "Save changes" : "Add party"}
        </Button>
      </div>
    </Dialog>
  );
}
