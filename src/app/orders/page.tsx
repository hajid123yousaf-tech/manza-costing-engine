"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { EditOnly, useAuth } from "@/lib/auth";
import { dateLabel } from "@/lib/attendanceSalary";
import { formatMoney } from "@/lib/format";
import { ORDER_STATUSES, orderTotal, type Order, type OrderItem, type OrderStatus } from "@/lib/orders";
import { Pager } from "@/components/inventory/InventoryUI";
import { ButtonLink, Card, EmptyState, ErrorNote, PageHeader, Pill, Spinner } from "@/components/ui";
import { PAGED_OVER, PAGE_ROWS } from "@/components/usePagedRows";

type OrderListRow = Pick<Order, "id" | "order_no" | "customer_name" | "order_date" | "delivery_date" | "status"> & { order_items: Pick<OrderItem, "quantity" | "unit_price_usd">[] };

export default function OrdersPage() {
  const router = useRouter();
  const { can } = useAuth();
  const allowed = can("orders", "view");
  const [orders, setOrders] = useState<{ rows: OrderListRow[]; count: number } | null>(null);
  /** Whether there are any orders at all, whatever the filter. */
  const [hasOrders, setHasOrders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<{ status: "all" | OrderStatus; page: number }>({ status: "all", page: 0 });

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    void (async () => {
      let q = supabase
        .from("orders")
        .select("id, order_no, customer_name, order_date, delivery_date, status, order_items(quantity, unit_price_usd)", { count: "exact" });
      if (filters.status !== "all") q = q.eq("status", filters.status);
      const from = filters.page * PAGE_ROWS;
      const { data, count, error } = await q
        .order("order_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        // The first page asks for as many rows as are shown without a pager.
        .range(from, from + (filters.page === 0 ? PAGED_OVER : PAGE_ROWS) - 1);
      if (!current) return;
      if (error) {
        setError(error.message);
        return;
      }
      const rows = (data ?? []) as OrderListRow[];
      const total = count ?? rows.length;
      setError(null);
      if (total > 0) setHasOrders(true);
      setOrders({ rows: total > PAGED_OVER ? rows.slice(0, PAGE_ROWS) : rows, count: total });
    })();
    return () => {
      current = false;
    };
  }, [allowed, filters]);

  if (!allowed) return null;

  return (
    <div>
      <PageHeader title="Orders" description="Customer orders, newest first.">
        <EditOnly>
          <ButtonLink href="/orders/new" variant="primary">
            New order
          </ButtonLink>
        </EditOnly>
      </PageHeader>

      {error ? <ErrorNote message={error} /> : null}

      <select
        className="field mb-5 max-w-[14rem]"
        value={filters.status}
        onChange={(e) => setFilters({ status: e.target.value as "all" | OrderStatus, page: 0 })}
        aria-label="Filter by status"
      >
        <option value="all">All statuses</option>
        {ORDER_STATUSES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>

      {!orders ? (
        error ? null : <Spinner label="Loading orders…" />
      ) : orders.rows.length === 0 ? (
        <EmptyState title={!hasOrders ? "No orders yet" : "No orders with this status"} />
      ) : (
        <>
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[0.95rem]">
              <thead>
                <tr className="border-b border-hairline text-[0.8rem] font-medium text-ink-soft">
                  <th className="px-5 py-3 font-medium">Order no.</th>
                  <th className="px-5 py-3 font-medium">Customer</th>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-5 py-3 font-medium">Delivery date</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Total value</th>
                </tr>
              </thead>
              <tbody>
                {orders.rows.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => router.push(`/orders/${o.id}`)}
                    className="cursor-pointer border-b border-hairline transition-colors last:border-0 hover:bg-canvas"
                  >
                    <td className="whitespace-nowrap px-5 py-3 font-medium text-ink">{o.order_no}</td>
                    <td className="px-5 py-3 text-ink">{o.customer_name}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-soft">{dateLabel(o.order_date)}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-ink-soft">
                      {o.delivery_date ? dateLabel(o.delivery_date) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3">
                      <Pill>{o.status}</Pill>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-bold text-ink">
                      {formatMoney(orderTotal(o.order_items), "USD")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        {orders.count > PAGED_OVER ? (
          <Pager page={filters.page} pageSize={PAGE_ROWS} count={orders.count} onChange={(page) => setFilters((f) => ({ ...f, page }))} />
        ) : null}
        </>
      )}
    </div>
  );
}
