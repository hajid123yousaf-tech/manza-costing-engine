"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Role = "owner" | "staff" | "payroll";

export interface UserRoleRow {
  user_id: string;
  email: string;
  role: Role;
  created_at: string;
}

/** The only page staff may open. */
export const STAFF_HOME = "/attendance-salary/attendance";
export const OWNER_HOME = "/costing-hub";
/** Payroll's home and module: the whole Attendance & Salary module. */
export const PAYROLL_HOME = "/attendance-salary";
export const LOGIN_PATH = "/login";

export function homeFor(role: Role): string {
  if (role === "owner") return OWNER_HOME;
  if (role === "payroll") return PAYROLL_HOME;
  return STAFF_HOME;
}

/** Owner opens everything. Payroll opens Attendance & Salary. Staff opens only the attendance page. */
export function canAccess(role: Role, pathname: string): boolean {
  if (role === "owner") return true;
  if (role === "payroll") return pathname === PAYROLL_HOME || pathname.startsWith(`${PAYROLL_HOME}/`);
  return pathname === STAFF_HOME || pathname.startsWith(`${STAFF_HOME}/`);
}

interface AuthState {
  /** True until the stored session (and its role) has been read. */
  loading: boolean;
  session: Session | null;
  /** null when signed in but no user_roles row exists for this user. */
  role: Role | null;
  roleError: string | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadRole = useCallback(async (s: Session | null) => {
    if (!s) {
      setRole(null);
      setRoleError(null);
      return;
    }
    const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", s.user.id).maybeSingle();
    if (error) {
      setRole(null);
      setRoleError(error.message);
      return;
    }
    const r = (data as { role: string } | null)?.role;
    setRole(r === "owner" || r === "staff" || r === "payroll" ? r : null);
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

  const value = useMemo<AuthState>(
    () => ({ loading, session, role, roleError, signOut }),
    [loading, session, role, roleError, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>.");
  return ctx;
}
