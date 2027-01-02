"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Pager } from "@/components/inventory/InventoryUI";

/** Lists up to this long are shown whole, without a pager. */
export const PAGED_OVER = 200;
export const PAGE_ROWS = 100;

/**
 * Shows a long list 100 rows at a time. A new `resetKey` (the filters) goes back
 * to the first page; other changes to the rows keep the page.
 */
export function usePagedRows<T>(rows: T[], resetKey: unknown): { rows: T[]; page: number; pager: ReactNode } {
  const [state, setState] = useState({ key: resetKey, page: 0 });
  // Forget the old page, or going back to an earlier filter would reopen it.
  if (state.key !== resetKey) setState({ key: resetKey, page: 0 });
  const paged = rows.length > PAGED_OVER;
  const last = Math.max(0, Math.ceil(rows.length / PAGE_ROWS) - 1);
  const page = paged && state.key === resetKey ? Math.min(state.page, last) : 0;
  const shown = useMemo(() => (paged ? rows.slice(page * PAGE_ROWS, (page + 1) * PAGE_ROWS) : rows), [rows, paged, page]);
  return {
    rows: shown,
    page,
    pager: paged ? (
      <Pager page={page} pageSize={PAGE_ROWS} count={rows.length} onChange={(p) => setState({ key: resetKey, page: p })} />
    ) : null,
  };
}
