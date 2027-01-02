"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { formatDate, formatDateTime } from "@/lib/format";
import { dateLabel } from "@/lib/ledgers";
import {
  CATEGORIES,
  DOC_KINDS,
  DOC_KIND_LIST,
  SUB_TYPES,
  categoryLabel,
  clearInventoryCaches,
  docModule,
  loadItems,
  reasonLabel,
  subTypeLabel,
  type Category,
  type Direction,
  type DocType,
  type InventoryItem,
  type InventoryStatus,
  type NamedItem,
  type RecordStamps,
} from "@/lib/inventory";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Button, Card, ErrorNote, Field, Pill, SectionHeading, Spinner, cn } from "@/components/ui";

const SECTIONS = [
  { href: "/inventory", label: "Overview" },
  { href: "/inventory/entries", label: "Stock entries" },
  ...DOC_KIND_LIST.map((k) => ({ href: DOC_KINDS[k].href, label: DOC_KINDS[k].label })),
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

/** For the element around a long table: the table scrolls inside it and its header row stays in view. */
export const TABLE_SCROLL =
  "max-h-[75vh] overflow-auto [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-surface [&_thead_th]:shadow-[inset_0_-1px_0_var(--color-hairline)]";

export function StatusPill({ status }: { status: InventoryStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[0.78rem] font-medium",
        status === "void" ? "border-danger-line bg-[#fdf2f2] text-danger-ink" : "border-[#bbe7cf] bg-[#effaf3] text-[#15803d]",
      )}
    >
      {status === "void" ? "Void" : "Posted"}
    </span>
  );
}

/** "Edited by a@b.com on 01 Jan 2027", for a record changed after it was created. */
export function EditedNote({ record }: { record: RecordStamps & { status?: InventoryStatus } }) {
  // Voiding is a change too, and a void record already says who voided it.
  if (!record.updated_by_email || record.status === "void") return null;
  return (
    <span className="block text-[0.78rem] text-ink-soft">
      Edited by {record.updated_by_email} on {formatDate(record.updated_at)}
    </span>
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

/* ---------- Records posted from a shipment ---------- */

/** A shipment number: a link when the user may open it. */
function ShipmentNumber({ id, no }: { id: string; no: string | null }) {
  const { can } = useAuth();
  if (!can("trade", "view")) return <>{no}</>;
  return (
    <Link href={`/trade/shipments/${id}`} className="font-medium text-ink underline underline-offset-2">
      {no ?? "the shipment"}
    </Link>
  );
}

/** "Imported" or "Export" with the shipment number, for an entry or document that a shipment posted. */
export function ShipmentBadge({ id, no, direction }: { id: string | null; no: string | null; direction: Direction }) {
  if (!id) return null;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[0.78rem] text-ink-soft">
      {direction === "in" ? <ImportedBadge /> : <Pill>Export</Pill>}
      <ShipmentNumber id={id} no={no} />
    </span>
  );
}

export function ImportedBadge() {
  return (
    <span className="inline-flex items-center rounded-full border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[0.74rem] font-medium text-[#1d4ed8]">
      Imported
    </span>
  );
}

/** Shown in place of Edit, Void and Restore. */
export function ManagedNote({ id, no, status }: { id: string; no: string | null; status: InventoryStatus }) {
  return (
    <span className="text-[0.78rem] text-ink-soft">
      Managed by shipment <ShipmentNumber id={id} no={no} />.{status === "posted" ? " Unpost it there to change." : ""}
    </span>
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

/* ---------- Searchable dropdown ---------- */

export interface SelectOption {
  id: string;
  label: string;
  /** A small badge after the label. */
  badge?: string | null;
  /** Small text at the end. */
  hint?: string;
}

/** An item as an option: its name, unit and type. */
export const itemOption = (i: NamedItem): SelectOption => ({
  id: i.id,
  label: i.name,
  hint: [i.unit, subTypeLabel(i)].filter(Boolean).join(", "),
});

const MAX_SHOWN = 60;

/** Places a floating list under its input, or above it when there is more room there. */
function floatingStyle(input: HTMLElement): CSSProperties {
  const box = input.getBoundingClientRect();
  const width = Math.min(Math.max(box.width, 320), window.innerWidth - 16);
  const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
  const below = window.innerHeight - box.bottom;
  return below < 280 && box.top > below
    ? { position: "fixed", left, width, right: "auto", top: "auto", bottom: window.innerHeight - box.top + 4 }
    : { position: "fixed", left, width, right: "auto", top: box.bottom + 4, marginTop: 0 };
}

/** A dropdown that filters its options as you type. */
export function SearchSelect({
  options,
  value,
  onChange,
  label,
  placeholder = "Type to search",
  autoFocus,
  floating = false,
  action,
  note,
}: {
  options: SelectOption[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** Use inside a scrolling table, which would cut off the list. */
  floating?: boolean;
  /** One more choice at the bottom of the list, such as creating a record. */
  action?: { label: string; onSelect: () => void };
  /** A line of text at the bottom of the list. */
  note?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState<CSSProperties>();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const selected = options.find((o) => o.id === value);
  const matches = useMemo(() => {
    if (!open) return [];
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return options.filter((o) => {
      const name = o.label.toLowerCase();
      return words.every((w) => name.includes(w));
    });
  }, [open, options, text]);
  const shown = matches.slice(0, MAX_SHOWN);
  /** The place of the last choice, the action included. */
  const last = shown.length - (action ? 0 : 1);

  useEffect(() => {
    if (!open || !floating) return;
    const follow = () => {
      if (inputRef.current) setPlace(floatingStyle(inputRef.current));
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open, floating]);

  function runAction() {
    setOpen(false);
    action?.onSelect();
  }

  function show() {
    if (open) return;
    if (floating && inputRef.current) setPlace(floatingStyle(inputRef.current));
    setText("");
    setActive(0);
    setOpen(true);
  }

  function choose(o: SelectOption) {
    onChange(o.id);
    setOpen(false);
  }

  return (
    <div className="relative">
      <input
        ref={inputRef}
        className="field"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={label}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={selected?.label ?? placeholder}
        value={open ? text : (selected?.label ?? "")}
        onFocus={show}
        onClick={show}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) show();
            else setActive((n) => Math.max(0, Math.min(last, n + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            if (shown[active]) choose(shown[active]);
            else if (action && active === shown.length) runAction();
          } else if (e.key === "Escape" && open) {
            // Closes the list only, not a dialog around it.
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          style={floating ? place : undefined}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-hairline bg-surface py-1 shadow-lg"
          // Keeps the focus in the input, also when this sits inside a label.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.preventDefault()}
        >
          {shown.map((o, i) => (
            <li
              key={o.id}
              role="option"
              aria-selected={o.id === value}
              ref={i === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
              className={cn("flex cursor-pointer items-baseline justify-between gap-3 px-3 py-2 text-[0.9rem] text-ink hover:bg-canvas", i === active && "bg-canvas")}
              onClick={() => choose(o)}
            >
              <span>
                {o.label}
                {o.badge ? (
                  <span className="ml-2">
                    <Pill>{o.badge}</Pill>
                  </span>
                ) : null}
              </span>
              {o.hint ? <span className="shrink-0 text-[0.78rem] text-ink-soft">{o.hint}</span> : null}
            </li>
          ))}
          {matches.length === 0 ? <li className="px-3 py-2 text-[0.88rem] text-ink-soft">Nothing found.</li> : null}
          {matches.length > MAX_SHOWN ? (
            <li className="px-3 py-2 text-[0.8rem] text-ink-soft">{matches.length - MAX_SHOWN} more. Type to narrow the list.</li>
          ) : null}
          {action ? (
            <li
              role="option"
              aria-selected={false}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 border-t border-hairline px-3 py-2 text-[0.9rem] font-medium text-ink hover:bg-canvas",
                active === shown.length && "bg-canvas",
              )}
              onClick={runAction}
            >
              <Plus size={15} /> {action.label}
            </li>
          ) : null}
          {note ? <li className="border-t border-hairline px-3 py-2 text-[0.8rem] text-ink-soft">{note}</li> : null}
        </ul>
      ) : null}
    </div>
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
  const draft = useFormDraft("item", form, setForm, { id: item?.id });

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
      ? await supabase.from("inventory_items").update({ ...row, updated_at: new Date().toISOString() }).eq("id", item.id).select("id").single()
      : await supabase.from("inventory_items").insert(row).select("id").single();
    clearInventoryCaches();
    setBusy(false);
    if (err) {
      setError(err.code === "23505" ? `"${row.name}" already exists in ${categoryLabel(row.category)}.` : err.message);
      return;
    }
    draft.clear();
    onSaved();
  }

  return (
    <Card className="mb-6 p-6 print:hidden">
      <SectionHeading title={item ? "Edit item" : "New item"} />
      <DraftBanner draft={draft} />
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
        <Button
          variant="ghost"
          onClick={() => {
            draft.clear();
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : item ? "Save changes" : "Add item"}
        </Button>
      </div>
    </Card>
  );
}

/* ---------- Dialogs ---------- */

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center whitespace-normal p-4 text-left print:hidden">
      <div className="absolute inset-0 bg-ink/30" />
      <div role="dialog" aria-modal="true" aria-label={title} className="relative flex max-h-full w-full max-w-lg flex-col overflow-y-auto rounded-2xl bg-surface p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-[1.15rem] font-semibold text-ink">{title}</h2>
          <Button variant="ghost" className="px-2.5" onClick={onClose} aria-label="Close">
            <X size={18} />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Asks for the required reason. `onVoid` returns an error message, or null when it worked and closed the dialog. */
export function VoidDialog({
  title,
  text,
  confirmLabel = "Void",
  onVoid,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel?: string;
  onVoid: (reason: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!reason.trim()) return setError("Enter the reason.");
    setBusy(true);
    setError(null);
    const err = await onVoid(reason.trim());
    setBusy(false);
    setError(err);
  }

  return (
    <Dialog title={title} onClose={onClose}>
      {error ? <ErrorNote message={error} /> : null}
      <p className="mb-3 text-[0.9rem] text-ink">{text}</p>
      <Field label="Reason">
        <input
          className="field"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !busy) void submit();
          }}
          autoFocus
        />
      </Field>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void submit()}>
          {busy ? "Saving…" : confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------- History ---------- */

type AuditTable = "inventory_items" | "inventory_entries" | "inventory_documents";
type Snapshot = Record<string, unknown>;

interface AuditRow {
  id: string;
  action: string;
  old_data: Snapshot | null;
  new_data: Snapshot | null;
  user_email: string | null;
  changed_at: string;
}

const ACTIONS: Record<string, string> = { create: "Created", update: "Edited", void: "Voided", restore: "Restored" };

/** The fields worth showing. Internal ids and stamps are left out. */
const AUDIT_FIELDS: Record<AuditTable, Record<string, string>> = {
  inventory_documents: {
    doc_date: "Date",
    supplier_name: "Supplier",
    destination: "Destination",
    vehicle_no: "Vehicle no",
    driver_name: "Driver name",
    reference: "Reference",
    remarks: "Remarks",
  },
  inventory_entries: {
    entry_date: "Date",
    item_id: "Item",
    direction: "In or out",
    quantity: "Quantity",
    rate: "Rate",
    reason: "Reason",
    party: "Party",
    reference_no: "Reference",
    note: "Note",
  },
  inventory_items: {
    name: "Name",
    category: "Category",
    sub_type: "Type",
    unit: "Unit",
    opening_qty: "Opening quantity",
    opening_rate: "Opening rate",
    min_level: "Minimum level",
    notes: "Notes",
    is_active: "Active",
  },
};

function auditValue(field: string, row: Snapshot, itemNames: Map<string, string>): string {
  const v = row[field];
  if (v === null || v === undefined || v === "") return "blank";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  const text = String(v);
  switch (field) {
    case "doc_date":
    case "entry_date":
      return dateLabel(text);
    case "item_id":
      return itemNames.get(text) ?? "another item";
    case "category":
      return categoryLabel(text as Category);
    case "sub_type":
      return subTypeLabel({ category: row.category as Category, sub_type: text }) ?? text;
    case "reason":
      return reasonLabel(text);
    case "direction":
      return text === "in" ? "In" : "Out";
    default:
      return text;
  }
}

export function HistoryDialog({ table, id, title, onClose }: { table: AuditTable; id: string; title: string; onClose: () => void }) {
  const [data, setData] = useState<{ rows: AuditRow[]; itemNames: Map<string, string> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const [rows, items] = await Promise.all([
          rowsOf<AuditRow>(
            supabase
              .from("inventory_audit_log")
              .select("id, action, old_data, new_data, user_email, changed_at")
              .eq("table_name", table)
              .eq("record_id", id)
              .order("changed_at", { ascending: false }),
          ),
          // Only entries store an item. They are shown only to users with stock access.
          table === "inventory_entries" ? loadItems() : [],
        ]);
        if (current) setData({ rows, itemNames: new Map(items.map((i) => [i.id, i.name])) });
      } catch (e) {
        if (current) setError(e instanceof Error ? e.message : "Could not load the history.");
      }
    })();
    return () => {
      current = false;
    };
  }, [table, id]);

  const fields = AUDIT_FIELDS[table];
  return (
    <Dialog title={`History: ${title}`} onClose={onClose}>
      {error ? <ErrorNote message={error} /> : null}
      {!data && !error ? <Spinner label="Loading history…" /> : null}
      {data?.rows.length === 0 ? <p className="text-[0.9rem] text-ink-soft">No history recorded yet.</p> : null}
      <ol className="space-y-3">
        {(data?.rows ?? []).map((r) => {
          const before = r.old_data ?? {};
          const after = r.new_data ?? {};
          const changed =
            r.action === "update" ? Object.keys(fields).filter((f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)) : [];
          return (
            <li key={r.id} className="rounded-xl border border-hairline p-3 text-[0.86rem]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold text-ink">{ACTIONS[r.action] ?? r.action}</span>
                <span className="text-[0.78rem] text-ink-soft">{formatDateTime(r.changed_at)}</span>
              </div>
              <p className="break-all text-[0.78rem] text-ink-soft">By {r.user_email || "unknown user"}</p>
              {r.action === "void" && after.void_reason ? <p className="mt-1 text-ink">Reason: {String(after.void_reason)}</p> : null}
              {changed.map((f) => (
                <p key={f} className="mt-1 break-words text-ink">
                  <span className="text-ink-soft">{fields[f]}:</span> {auditValue(f, before, data!.itemNames)} to {auditValue(f, after, data!.itemNames)}
                </p>
              ))}
              {r.action === "update" && changed.length === 0 ? (
                <p className="mt-1 text-ink-soft">{table === "inventory_documents" ? "Only the lines were changed." : "No field was changed."}</p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Dialog>
  );
}
