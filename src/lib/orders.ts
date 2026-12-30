/** Standalone customer orders (tables: orders, order_items). */

export const ORDER_STATUSES = ["Confirmed", "In production", "Ready", "Shipped", "Paid", "Cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Order {
  id: string;
  order_no: string;
  customer_name: string;
  customer_contact: string | null;
  order_date: string;
  delivery_date: string | null;
  price_terms: string | null;
  status: OrderStatus;
  notes: string | null;
}

export interface OrderItem {
  id: string;
  product: string;
  size: string | null;
  quantity: number;
  unit_price_usd: number;
}

export function orderTotal(items: { quantity: number | string; unit_price_usd: number | string }[]): number {
  return items.reduce((sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unit_price_usd) || 0), 0);
}
