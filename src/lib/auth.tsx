"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Role = "owner" | "staff" | "payroll" | "custom";

/** The permission keys, in the order they are listed on the Users page. */
export const MODULES = [
  { key: "costing", label: "Costing Hub", href: "/costing-hub" },
  { key: "formulae", label: "Formulae", href: "/formulae" },
  { key: "attendance", label: "Attendance", href: "/attendance-salary/attendance" },
  { key: "salary", label: "Salary", href: "/attendance-salary" },
  { key: "ledgers", label: "Ledgers", href: "/ledgers" },
  { key: "orders", label: "Orders", href: "/orders" },
  { key: "quotation", label: "Quotation", href: "/quotation" },
  { key: "inventory", label: "Inventory stock", href: "/inventory" },
  { key: "inventory_gatepass", label: "Gatepass", href: "/inventory/gate-in" },
  { key: "inventory_utilization", label: "Utilization", href: "/inventory/utilization" },
] as const;

export type ModuleKey = (typeof MODULES)[number]["key"];
export type Level = "view" | "add" | "edit";
/** A missing key means no access; each level includes the lower ones (view < add < edit). */
export type Permissions = Partial<Record<ModuleKey, Level>>;

const RANK: Record<Level, number> = { view: 1, add: 2, edit: 3 };

/** The only modules where "add" is a valid level. */
export const ADD_MODULES: readonly ModuleKey[] = ["ledgers", "inventory", "inventory_gatepass", "inventory_utilization"];

const DOCUMENT_MODULES: readonly ModuleKey[] = ["inventory_gatepass", "inventory_utilization"];
/** Access to any of these shows Inventory in the menu. */
export const INVENTORY_MODULES: readonly ModuleKey[] = ["inventory", ...DOCUMENT_MODULES];

export interface UserRoleRow {
  user_id: string;
  email: string;
  role: Role;
  permissions: Permissions | null;
  created_at: string;
}

export const LOGIN_PATH = "/login";

/** Where a user lands: the first of these they can open. Salary precedes Attendance so payroll keeps its home page. */
const HOME_ORDER: ModuleKey[] = ["costing", "salary", "attendance", "ledgers", "orders", "quotation", ...INVENTORY_MODULES, "formulae"];

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

/**
 * The module a page belongs to; null for pages outside every module (Users).
 * Everything under /attendance-salary except the attendance page is Salary.
 * The inventory documents pages belong to two modules: use modulesFor there.
 */
export function moduleFor(pathname: string): ModuleKey | null {
  if (under(pathname, "/inventory/gate-out")) return "inventory_gatepass";
  const hits = MODULES.filter((m) => under(pathname, m.href));
  return hits.sort((a, b) => b.href.length - a.href.length)[0]?.key ?? null;
}

/** Every module a page belongs to: access to one of them is enough to open it. */
function modulesFor(pathname: string): readonly ModuleKey[] {
  if (under(pathname, "/inventory/documents")) return DOCUMENT_MODULES;
  const m = moduleFor(pathname);
  return m ? [m] : [];
}

/** Pages where "add" is enough to create something. Everywhere else changes need "edit". */
const ADD_PAGES = [
  /^\/ledgers$/,
  /^\/ledgers\/vouchers$/,
  /^\/ledgers\/(employees|expenses)\/[^/]+$/,
  /^\/inventory$/,
  /^\/inventory\/entries(\/new)?$/,
  /^\/inventory\/(gate-in|gate-out|utilization|documents)(\/|$)/,
];

/** Keeps only known modules and levels from the jsonb column. */
export function cleanPermissions(raw: unknown): Permissions {
  const src = (raw ?? {}) as Record<string, unknown>;
  const out: Permissions = {};
  for (const { key } of MODULES) {
    const level = src[key];
    if (level === "view" || level === "edit" || (level === "add" && ADD_MODULES.includes(key))) out[key] = level;
  }
  return out;
}

interface AuthState {
  /** True until the stored session (and its role) has been read. */
  loading: boolean;
  session: Session | null;
  /** null when signed in but no user_roles row exists for this user. */
  role: Role | null;
  roleError: string | null;
  /** Owner: always true. */
  can: (module: ModuleKey, level: Level) => boolean;
  /** Whether the signed-in user may open this page. Pages outside every module are for owners. */
  canOpen: (pathname: string) => boolean;
  /** Whether the user can add or edit anything on this page; if not, it is view only. */
  canChange: (pathname: string) => boolean;
  /** Where to send a user who may not open this page; null when they have no module at all. */
  fallbackFor: (pathname: string) => string | null;
  /** The first module the user can open; null when there is none. */
  home: string | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [permissions, setPermissions] = useState<Permissions>({});
  const [roleError, setRoleError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadRole = useCallback(async (s: Session | null) => {
    if (!s) {
      setRole(null);
      setPermissions({});
      setRoleError(null);
      return;
    }
    const { data, error } = await supabase.from("user_roles").select("role, permissions").eq("user_id", s.user.id).maybeSingle();
    if (error) {
      setRole(null);
      setPermissions({});
      setRoleError(error.message);
      return;
    }
    const row = data as { role: string; permissions: unknown } | null;
    const r = row?.role;
    setRole(r === "owner" || r === "staff" || r === "payroll" || r === "custom" ? r : null);
    setPermissions(cleanPermissions(row?.permissions));
    setRoleError(null);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!alive) return;
      setSession(data.session);
      await loadRole(data.session);
      if (alive) setLoading(false);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "INITIAL_SESSION") return;
      setSession(s);
      // Defer the query: supabase-js must not be awaited inside this callback.
      window.setTimeout(() => {
        if (event === "TOKEN_REFRESHED") return;
        setLoading(true);
        void loadRole(s).then(() => alive && setLoading(false));
      }, 0);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [loadRole]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const value = useMemo<AuthState>(() => {
    const can = (module: ModuleKey, level: Level) => {
      if (role === "owner") return true;
      if (!role) return false;
      const has = permissions[module];
      return !!has && RANK[has] >= RANK[level];
    };
    const canOpen = (pathname: string) => {
      const modules = modulesFor(pathname);
      if (modules.length === 0) return role === "owner";
      // Pages that only create a record (/orders/new, /inventory/entries/new) need add access.
      // Modules without an "add" level reach it only with "edit".
      return modules.some((m) => can(m, pathname.endsWith("/new") ? "add" : "view"));
    };
    const canChange = (pathname: string) => {
      const level: Level = ADD_PAGES.some((p) => p.test(pathname)) ? "add" : "edit";
      // The inventory overview also has the buttons for new gate passes and utilizations.
      const modules = pathname === "/inventory" ? INVENTORY_MODULES : modulesFor(pathname);
      return modules.some((m) => can(m, level));
    };
    const first = HOME_ORDER.find((k) => can(k, "view"));
    const home = MODULES.find((m) => m.key === first)?.href ?? null;
    const fallbackFor = (pathname: string) =>
      (under(pathname, "/inventory") ? ["/inventory", "/inventory/gate-in", "/inventory/utilization"].find(canOpen) : undefined) ?? home;
    return { loading, session, role, roleError, can, canOpen, canChange, fallbackFor, home, signOut };
  }, [loading, session, role, permissions, roleError, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>.");
  return ctx;
}

function LevelOnly({ level, children }: { level: Level; children: ReactNode }) {
  const { can } = useAuth();
  const m = moduleFor(usePathname() || "/");
  return m && can(m, level) ? <>{children}</> : null;
}

/** Shows its children only when the user can edit the module of the current page. */
export function EditOnly({ children }: { children: ReactNode }) {
  return <LevelOnly level="edit">{children}</LevelOnly>;
}

/** Same, for buttons that create a record: add access is enough. */
export function AddOrEdit({ children }: { children: ReactNode }) {
  return <LevelOnly level="add">{children}</LevelOnly>;
}
