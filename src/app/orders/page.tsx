"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { EditOnly, useAuth } from "@/lib/auth";
import { dateLabel } from "@/lib/attendanceSalary";
import { formatMoney } from "@/lib/format";
import { ORDER_STATUSES, orderTotal, type Order, type OrderItem, type OrderStatus } from "@/lib/orders";
import { ButtonLink, Card, EmptyState, ErrorNote, PageHeader, Pill, Spinner } from "@/components/ui";

type OrderListRow = Order & { order_items: Pick<OrderItem, "quantity" | "unit_price_usd">[] };

export default function OrdersPage() {
  const router = useRouter();
  const { can } = useAuth();
  const allowed = can("orders", "view");
  const [orders, setOrders] = useState<OrderListRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<"all" | OrderStatus>("all");

  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*, order_items(quantity, unit_price_usd)")
        .order("order_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) setError(error.message);
      else setOrders((data ?? []) as OrderListRow[]);
    })();
  }, [allowed]);

  if (!allowed) return null;

  const filtered = (orders ?? []).filter((o) => status === "all" || o.status === status);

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
        value={status}
        onChange={(e) => setStatus(e.target.value as "all" | OrderStatus)}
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
      ) : filtered.length === 0 ? (
        <EmptyState title={orders.length === 0 ? "No orders yet" : "No orders with this status"} />
      ) : (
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
                {filtered.map((o) => (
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
      )}
    </div>
  );
}
