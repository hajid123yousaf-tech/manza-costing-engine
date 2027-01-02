"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { clearCache } from "@/lib/dataCache";
import { CATEGORIES, SUB_TYPES, categoryLabel, docModule, type Category, type DocType, type InventoryItem } from "@/lib/inventory";
import { Button, Card, ErrorNote, Field, SectionHeading, cn } from "@/components/ui";

const SECTIONS = [
  { href: "/inventory", label: "Overview" },
  { href: "/inventory/entries", label: "Entries" },
  { href: "/inventory/documents", label: "Documents" },
];

export function InventorySubNav() {
  const pathname = usePathname() || "/inventory";
  const { canOpen } = useAuth();
  return (
    <nav className="-mx-4 mb-6 overflow-x-auto px-4 print:hidden sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-1 rounded-full border border-hairline bg-surface p-1">
        {SECTIONS.filter((s) => canOpen(s.href)).map((s) => {
          const active =
            s.href === "/inventory"
              ? pathname === s.href || pathname.startsWith("/inventory/items/")
              : pathname === s.href || pathname.startsWith(`${s.href}/`);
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

/** An entry's document: a link when the user may open it, otherwise just its number. */
export function DocumentRef({ id, doc }: { id: string | null; doc: { doc_no: string; doc_type: DocType } | null }) {
  const { can } = useAuth();
  if (!id || !doc) return <>-</>;
  if (!can(docModule(doc.doc_type), "view")) return <>{doc.doc_no}</>;
  return (
    <Link href={`/inventory/documents/${id}`} className="font-medium text-ink underline underline-offset-2">
      {doc.doc_no}
    </Link>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-2xl border border-hairline bg-surface p-1">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          onClick={() => onChange(t.value)}
          className={cn(
            "rounded-full px-3.5 py-1.5 text-[0.85rem] font-medium transition-colors",
            value === t.value ? "bg-ink text-white" : "text-ink-soft hover:text-ink",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  count,
  onChange,
}: {
  page: number;
  pageSize: number;
  count: number;
  onChange: (page: number) => void;
}) {
  if (count === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[0.88rem] text-ink-soft">
      <span>
        {page * pageSize + 1}-{Math.min((page + 1) * pageSize, count)} of {count}
      </span>
      <div className="flex gap-2">
        <Button disabled={page === 0} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button disabled={(page + 1) * pageSize >= count} onClick={() => onChange(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}

/* ---------- Item picker ---------- */

type PickItem = Pick<InventoryItem, "id" | "name" | "category">;
/** Unique, because a name is unique within its category. */
const pickLabel = (i: PickItem) => `${i.name} (${categoryLabel(i.category)})`;

/** The suggestions behind every ItemPicker on the page. Render once. */
export function ItemOptions({ items }: { items: PickItem[] }) {
  return (
    <datalist id="inventory-items">
      {items.map((i) => (
        <option key={i.id} value={pickLabel(i)} />
      ))}
    </datalist>
  );
}

/** Type to search. `onPick` gets "" until the text matches an item. */
export function ItemPicker({ items, onPick, label }: { items: PickItem[]; onPick: (id: string) => void; label: string }) {
  const [text, setText] = useState("");
  return (
    <input
      className="field"
      list="inventory-items"
      placeholder="Type to search…"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const typed = e.target.value;
        setText(typed);
        onPick(items.find((i) => pickLabel(i).toLowerCase() === typed.trim().toLowerCase())?.id ?? "");
      }}
      aria-label={label}
    />
  );
}

/* ---------- Item form ---------- */

export function ItemForm({
  item,
  onSaved,
  onCancel,
}: {
  /** Omit to add a new item. */
  item?: InventoryItem & { notes: string | null };
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    name: item?.name ?? "",
    category: item?.category ?? ("yarn" as Category),
    sub_type: item?.sub_type ?? "",
    unit: item?.unit ?? "kg",
    opening_qty: item ? String(item.opening_qty) : "0",
    opening_rate: item ? String(item.opening_rate) : "0",
    min_level: item?.min_level != null ? String(item.min_level) : "",
    notes: item?.notes ?? "",
    is_active: item?.is_active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!form.name.trim()) return setError("Enter the item name.");
    if (!form.unit.trim()) return setError("Enter the unit.");
    const numbers = [form.opening_qty, form.opening_rate, form.min_level].map(Number);
    if (numbers.some((n) => !(n >= 0))) return setError("Quantities and rates must be zero or more.");
    setBusy(true);
    setError(null);
    const row = {
      name: form.name.trim(),
      category: form.category,
      sub_type: form.sub_type || null,
      unit: form.unit.trim(),
      opening_qty: numbers[0],
      opening_rate: numbers[1],
      min_level: form.min_level === "" ? null : numbers[2],
      notes: form.notes.trim() || null,
      is_active: form.is_active,
    };
    const { error: err } = item
      ? await supabase.from("inventory_items").update(row).eq("id", item.id).select("id").single()
      : await supabase.from("inventory_items").insert(row).select("id").single();
    clearCache("inventory_items");
    setBusy(false);
    if (err) {
      setError(err.code === "23505" ? `"${row.name}" already exists in ${categoryLabel(row.category)}.` : err.message);
      return;
    }
    onSaved();
  }

  return (
    <Card className="mb-6 p-6 print:hidden">
      <SectionHeading title={item ? "Edit item" : "New item"} />
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Name">
          <input className="field" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Category">
          <select className="field" value={form.category} onChange={(e) => set({ category: e.target.value as Category, sub_type: "" })}>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Type">
          <select
            className="field"
            value={form.sub_type}
            disabled={SUB_TYPES[form.category].length === 0}
            onChange={(e) => set({ sub_type: e.target.value })}
          >
            <option value="">None</option>
            {SUB_TYPES[form.category].map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Unit" hint="e.g. kg, meter, pcs">
          <input className="field" value={form.unit} onChange={(e) => set({ unit: e.target.value })} />
        </Field>
        <Field label="Opening quantity">
          <input type="number" min="0" step="0.001" className="field" value={form.opening_qty} onChange={(e) => set({ opening_qty: e.target.value })} />
        </Field>
        <Field label="Opening rate (PKR)">
          <input type="number" min="0" step="0.01" className="field" value={form.opening_rate} onChange={(e) => set({ opening_rate: e.target.value })} />
        </Field>
        <Field label="Minimum level" hint="Flags low stock at or below this. Leave blank for none.">
          <input type="number" min="0" step="0.001" className="field" value={form.min_level} onChange={(e) => set({ min_level: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Notes">
            <input className="field" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </div>
        {item ? (
          <label className="flex items-center gap-2 self-end pb-2.5 text-[0.9rem] text-ink">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set({ is_active: e.target.checked })} />
            Active
          </label>
        ) : null}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : item ? "Save changes" : "Add item"}
        </Button>
      </div>
    </Card>
  );
}

/* ---------- Void with a required reason ---------- */

export function VoidForm({ label, onVoid, onCancel }: { label: string; onVoid: (reason: string) => Promise<void>; onCancel: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-w-[15rem] flex-col gap-2">
      <input
        className="field"
        placeholder="Reason for voiding"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-label="Reason for voiding"
        autoFocus
      />
      <div className="flex gap-2">
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="danger"
          disabled={busy || !reason.trim()}
          onClick={async () => {
            setBusy(true);
            await onVoid(reason.trim());
            setBusy(false);
          }}
        >
          {busy ? "Voiding…" : label}
        </Button>
      </div>
    </div>
  );
}
