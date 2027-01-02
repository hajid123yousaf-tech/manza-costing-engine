"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth } from "./auth";

const SAVE_DELAY_MS = 500;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface StoredDraft<T> {
  /** When it was saved, as an ISO date. */
  at: string;
  /** What the form held before the first change. */
  base: string;
  values: T;
}

/** JSON with sorted keys, so equal values always give equal text. */
const toText = (values: unknown) =>
  JSON.stringify(values, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );

// Storage can be full or blocked. The form works without drafts then.

function readDraft<T>(key: string, current: string, isRecord: boolean): StoredDraft<T> | null {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as StoredDraft<T>;
    if (!(Date.now() - Date.parse(draft.at) < MAX_AGE_MS)) return null;
    if (toText(draft.values) === current) return null;
    // Somebody saved the record in the meantime. The draft would undo that change.
    if (isRecord && draft.base !== current) return null;
    return draft;
  } catch {
    return null;
  }
}

function writeDraft(key: string, base: string, text: string) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify({ at: new Date().toISOString(), base, values: JSON.parse(text) }));
  } catch {}
}

function removeDraft(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {}
}

export interface FormDraft {
  /** When the draft that was found was saved; null when there is none to offer. */
  foundAt: string | null;
  restore: () => void;
  discard: () => void;
  /** Call after a successful save and on Cancel. What the form holds next counts as unchanged. */
  clear: () => void;
}

/**
 * Keeps what is typed in a form in this browser tab, so a page refresh does not lose it.
 * Show the result with <DraftBanner>. Never pass files or passwords in `values`.
 */
export function useFormDraft<T>(
  /** The form. Forms that must not share a draft need different names. */
  name: string,
  values: T,
  onRestore: (values: T) => void,
  {
    id,
    active = true,
  }: {
    /** The saved record being edited. Leave it out for a new one. */
    id?: string | null;
    /** False while the form is loading, closed or view only. */
    active?: boolean;
  } = {},
): FormDraft {
  const { session } = useAuth();
  const userId = session?.user.id;
  const key = active && userId ? `manza-draft:${userId}:${name}:${id || "new"}` : null;
  const text = toText(values);

  const [state, setState] = useState<{ key: string | null; base: string | null; found: StoredDraft<T> | null }>({ key: null, base: null, found: null });
  const timer = useRef<number | undefined>(undefined);
  /** The key this form stored a draft under. */
  const written = useRef<string | null>(null);

  // Another form or record, or a cleared draft: what the form holds now is the starting point.
  if (state.key !== key || (key && state.base === null)) {
    setState({ key, base: key ? text : null, found: key && state.key !== key ? readDraft<T>(key, text, !!id) : null });
  }

  useEffect(() => {
    if (!key || state.key !== key || state.base === null) return;
    if (text === state.base) {
      if (written.current === key) {
        removeDraft(key);
        written.current = null;
      }
      return;
    }
    const base = state.base;
    timer.current = window.setTimeout(() => {
      writeDraft(key, base, text);
      written.current = key;
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer.current);
  }, [key, text, state]);

  return {
    foundAt: state.key === key ? (state.found?.at ?? null) : null,
    restore: () => {
      if (!state.found) return;
      written.current = key;
      onRestore(state.found.values);
      setState((s) => ({ ...s, found: null }));
    },
    discard: () => {
      if (key) removeDraft(key);
      setState((s) => ({ ...s, found: null }));
    },
    clear: () => {
      window.clearTimeout(timer.current);
      written.current = null;
      if (key) removeDraft(key);
      setState((s) => ({ ...s, base: null, found: null }));
    },
  };
}
