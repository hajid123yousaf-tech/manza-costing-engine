"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { EditOnly, useAuth } from "@/lib/auth";
import { todayIso } from "@/lib/attendanceSalary";
import { formatMoney } from "@/lib/format";
import { ORDER_STATUSES, orderTotal, type Order, type OrderItem, type OrderStatus } from "@/lib/orders";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Button, ButtonLink, Card, ErrorNote, Field, PageHeader, SectionHeading, Spinner, SuccessNote } from "@/components/ui";

const PRICE_TERMS = ["FOB", "CNF", "CIF"];

interface OrderForm {
  order_no: string;
  customer_name: string;
  customer_contact: string;
  order_date: string;
  delivery_date: string;
  price_terms: string;
  status: OrderStatus;
  notes: string;
}

interface ItemRow {
  key: number;
  /** Database id; null until the row is saved. */
  id: string | null;
  product: string;
  size: string;
  quantity: string;
  unit_price_usd: string;
}

const emptyItem = (key: number): ItemRow => ({ key, id: null, product: "", size: "", quantity: "", unit_price_usd: "" });
const isBlank = (r: ItemRow) => !r.product.trim() && !r.size.trim() && !r.quantity && !r.unit_price_usd;

/** Next free number of this year: ORD-YYYY-001, ORD-YYYY-002, … */
async function suggestOrderNo(): Promise<string> {
  const prefix = `ORD-${todayIso().slice(0, 4)}-`;
  const { data, error } = await supabase
    .from("orders")
    .select("order_no")
    .like("order_no", `${prefix}%`)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  const used = (data ?? []).map((o) => Number((o.order_no as string).slice(prefix.length))).filter(Number.isInteger);
  return `${prefix}${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
}

/** Create (/orders/new) and edit (/orders/[id]) a customer order. */
export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const router = useRouter();
  const { can } = useAuth();
  const allowed = can("orders", "view");
  const [form, setForm] = useState<OrderForm | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  /** Ids of the item rows stored in the database, to find the removed ones on save. */
  const [savedItemIds, setSavedItemIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      if (isNew) {
        const orderNo = await suggestOrderNo();
        setForm({
          order_no: orderNo,
          customer_name: "",
          customer_contact: "",
          order_date: todayIso(),
          delivery_date: "",
          price_terms: "FOB",
          status: "Confirmed",
          notes: "",
        });
        setItems([emptyItem(1)]);
        setSavedItemIds([]);
        return;
      }
      const [orderRes, itemRes] = await Promise.all([
        supabase
          .from("orders")
          .select("order_no, customer_name, customer_contact, order_date, delivery_date, price_terms, status, notes")
          .eq("id", id)
          .single(),
        supabase.from("order_items").select("id, product, size, quantity, unit_price_usd").eq("order_id", id).order("created_at", { ascending: true }),
      ]);
      const err = orderRes.error || itemRes.error;
      if (err) throw new Error(err.message);
      const o = orderRes.data as Order;
      const rows = (itemRes.data ?? []) as OrderItem[];
      setForm({
        order_no: o.order_no,
        customer_name: o.customer_name,
        customer_contact: o.customer_contact ?? "",
        order_date: o.order_date,
        delivery_date: o.delivery_date ?? "",
        price_terms: o.price_terms ?? "FOB",
        status: o.status,
        notes: o.notes ?? "",
      });
      setItems(
        rows.map((r, i) => ({
          key: i + 1,
          id: r.id,
          product: r.product,
          size: r.size ?? "",
          quantity: String(r.quantity),
          unit_price_usd: String(r.unit_price_usd),
        })),
      );
      setSavedItemIds(rows.map((r) => r.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the order.");
    }
  }, [id, isNew]);

  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      await load();
    })();
  }, [load, allowed]);

  const draft = useFormDraft(
    "order",
    // The status of a saved order is stored at once, so it is not part of the draft.
    { form: form && (isNew ? form : { ...form, status: undefined }), items },
    (v) => {
      setForm((f) => (f && v.form ? { ...v.form, status: v.form.status ?? f.status } : f));
      setItems(v.items);
    },
    { id: isNew ? null : id, active: !!form && can("orders", "edit") },
  );

  if (!allowed) return null;

  const set = (patch: Partial<OrderForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const patchItem = (key: number, patch: Partial<ItemRow>) =>
    setItems((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function validate(f: OrderForm, rows: ItemRow[]): string | null {
    if (!f.order_no.trim()) return "Enter the order number.";
    if (!f.customer_name.trim()) return "Enter the customer name.";
    if (!f.order_date) return "Enter the order date.";
    for (const r of rows) {
      const n = items.indexOf(r) + 1;
      if (!r.product.trim()) return `Item ${n}: enter the product.`;
      if (!Number.isInteger(Number(r.quantity)) || Number(r.quantity) <= 0) return `Item ${n}: quantity must be a whole number above zero.`;
      if (r.unit_price_usd === "" || !(Number(r.unit_price_usd) >= 0)) return `Item ${n}: enter the unit price.`;
    }
    return null;
  }

  /** Inserts last, so saving again after an error never duplicates rows. */
  async function saveItems(orderId: string, rows: ItemRow[]) {
    const now = Date.now();
    const payload = (r: ItemRow) => ({
      order_id: orderId,
      product: r.product.trim(),
      size: r.size.trim() || null,
      quantity: Number(r.quantity),
      unit_price_usd: Number(r.unit_price_usd),
    });
    const removed = savedItemIds.filter((itemId) => !rows.some((r) => r.id === itemId));
    const existing = rows.filter((r) => r.id).map((r) => ({ id: r.id, ...payload(r) }));
    // Rows are listed by created_at; 1 ms steps keep them in the typed order.
    const added = rows.filter((r) => !r.id).map((r, i) => ({ ...payload(r), created_at: new Date(now + i).toISOString() }));

    if (removed.length) {
      const { error } = await supabase.from("order_items").delete().in("id", removed);
      if (error) throw new Error(error.message);
    }
    if (existing.length) {
      const { error } = await supabase.from("order_items").upsert(existing);
      if (error) throw new Error(error.message);
    }
    if (added.length) {
      const { error } = await supabase.from("order_items").insert(added);
      if (error) throw new Error(error.message);
    }
  }

  async function save() {
    if (!form) return;
    setNotice(null);
    const rows = items.filter((r) => !isBlank(r));
    const problem = validate(form, rows);
    setError(problem);
    if (problem) return;

    setBusy(true);
    const details = {
      order_no: form.order_no.trim(),
      customer_name: form.customer_name.trim(),
      customer_contact: form.customer_contact.trim() || null,
      order_date: form.order_date,
      delivery_date: form.delivery_date || null,
      price_terms: form.price_terms,
      notes: form.notes.trim() || null,
    };
    try {
      const res = isNew
        ? await supabase.from("orders").insert({ ...details, status: form.status }).select("id").single()
        : await supabase.from("orders").update(details).eq("id", id).select("id").single();
      if (res.error) {
        throw new Error(res.error.code === "23505" ? `Order number ${details.order_no} is already used.` : res.error.message);
      }
      const orderId = res.data.id as string;
      try {
        await saveItems(orderId, rows);
      } catch (e) {
        // Do not leave a new order behind without its items.
        if (isNew) await supabase.from("orders").delete().eq("id", orderId);
        throw e;
      }
      if (isNew) {
        draft.clear();
        router.replace(`/orders/${orderId}`);
      } else {
        await load();
        draft.clear();
        setNotice("Order saved.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the order.");
    }
    setBusy(false);
  }

  /** On a saved order the status is stored at once; on a new one it is saved with the form. */
  async function changeStatus(status: OrderStatus) {
    if (!form) return;
    const previous = form.status;
    set({ status });
    if (isNew) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error } = await supabase.from("orders").update({ status }).eq("id", id).select("id").single();
    setBusy(false);
    if (error) {
      set({ status: previous });
      setError(error.message);
    } else {
      setNotice(`Status changed to ${status}.`);
    }
  }

  async function deleteOrder() {
    setBusy(true);
    setError(null);
    const { error } = await supabase.from("orders").delete().eq("id", id);
    if (error) {
      setBusy(false);
      setError(error.message);
      return;
    }
    draft.clear();
    router.push("/orders");
  }

  return (
    <div>
      <PageHeader title={isNew ? "New order" : "Order"} description={isNew ? undefined : form?.order_no}>
        <ButtonLink href="/orders" variant="ghost">
          Back to orders
        </ButtonLink>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      {!form ? (
        error ? null : <Spinner label="Loading order…" />
      ) : (
        <>
          <DraftBanner draft={draft} />
          <Card className="mb-6 p-6">
            <SectionHeading title="Order details" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Order number">
                <input className="field" value={form.order_no} onChange={(e) => set({ order_no: e.target.value })} />
              </Field>
              <Field label="Customer name">
                <input className="field" value={form.customer_name} onChange={(e) => set({ customer_name: e.target.value })} />
              </Field>
              <Field label="Customer contact">
                <input className="field" value={form.customer_contact} onChange={(e) => set({ customer_contact: e.target.value })} />
              </Field>
              <Field label="Order date">
                <input type="date" className="field" value={form.order_date} onChange={(e) => set({ order_date: e.target.value })} />
              </Field>
              <Field label="Delivery date">
                <input type="date" className="field" value={form.delivery_date} onChange={(e) => set({ delivery_date: e.target.value })} />
              </Field>
              <Field label="Price terms">
                <select className="field" value={form.price_terms} onChange={(e) => set({ price_terms: e.target.value })}>
                  {PRICE_TERMS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Status" hint={isNew || !can("orders", "edit") ? undefined : "Saved as soon as you change it."}>
                <select
                  className="field"
                  value={form.status}
                  disabled={busy || !can("orders", "edit")}
                  onChange={(e) => void changeStatus(e.target.value as OrderStatus)}
                >
                  {ORDER_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Notes">
                  <textarea className="field" rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                </Field>
              </div>
            </div>
          </Card>

          <Card className="mb-6 p-6">
            <SectionHeading title="Items" />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-left text-[0.9rem]">
                <thead>
                  <tr className="border-b border-hairline text-[0.8rem] text-ink-soft">
                    <th className="px-2 py-2 font-medium">Product</th>
                    <th className="w-[9rem] px-2 py-2 font-medium">Size</th>
                    <th className="w-[8rem] px-2 py-2 text-right font-medium">Quantity</th>
                    <th className="w-[9rem] px-2 py-2 text-right font-medium">Unit price (USD)</th>
                    <th className="w-[9rem] px-2 py-2 text-right font-medium">Value</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((r, i) => (
                    <tr key={r.key} className="border-b border-hairline">
                      <td className="px-2 py-2">
                        <input
                          className="field"
                          value={r.product}
                          onChange={(e) => patchItem(r.key, { product: e.target.value })}
                          aria-label={`Item ${i + 1} product`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          className="field"
                          value={r.size}
                          onChange={(e) => patchItem(r.key, { size: e.target.value })}
                          aria-label={`Item ${i + 1} size`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="field text-right tabular-nums"
                          value={r.quantity}
                          onChange={(e) => patchItem(r.key, { quantity: e.target.value })}
                          aria-label={`Item ${i + 1} quantity`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="number"
                          min="0"
                          step="0.001"
                          className="field text-right tabular-nums"
                          value={r.unit_price_usd}
                          onChange={(e) => patchItem(r.key, { unit_price_usd: e.target.value })}
                          aria-label={`Item ${i + 1} unit price`}
                        />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-ink">
                        {formatMoney(orderTotal([r]), "USD")}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <EditOnly>
                          <Button
                            variant="ghost"
                            className="px-2.5 text-danger-ink"
                            onClick={() => setItems((list) => list.filter((x) => x.key !== r.key))}
                          >
                            <X size={15} /> Remove
                          </Button>
                        </EditOnly>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <EditOnly>
                <Button onClick={() => setItems((list) => [...list, emptyItem(Math.max(0, ...list.map((r) => r.key)) + 1)])}>
                  <Plus size={16} /> Add row
                </Button>
              </EditOnly>
              <p className="text-[1.05rem] font-bold text-ink">Total value: {formatMoney(orderTotal(items), "USD")}</p>
            </div>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <EditOnly>
              {isNew ? (
                <span />
              ) : confirmingDelete ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[0.9rem] text-ink">Delete this order and its items?</span>
                  <Button variant="danger" disabled={busy} onClick={() => void deleteOrder()}>
                    Yes, delete
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => setConfirmingDelete(false)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button variant="danger" disabled={busy} onClick={() => setConfirmingDelete(true)}>
                  Delete order
                </Button>
              )}
            </EditOnly>
            <EditOnly>
              <Button variant="primary" disabled={busy} onClick={() => void save()}>
                {busy ? "Saving…" : isNew ? "Create order" : "Save changes"}
              </Button>
            </EditOnly>
          </div>
        </>
      )}
    </div>
  );
}
