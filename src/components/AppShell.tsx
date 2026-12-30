"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { AuthProvider, LOGIN_PATH, canAccess, homeFor, useAuth } from "@/lib/auth";
import { Sidebar } from "./Sidebar";
import { MobileTabBar } from "./MobileTabBar";
import { Button, Card, Spinner } from "./ui";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <Gate>{children}</Gate>
    </AuthProvider>
  );
}

/**
 * Phase 1 access control (in the browser):
 *  - not logged in → /login
 *  - staff on any page but attendance → the attendance page
 *  - payroll outside Attendance & Salary → the Attendance & Salary home
 *  - logged in without a user_roles row → told to ask the owner
 */
function Gate({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { loading, session, role, roleError, signOut } = useAuth();
  const onLogin = pathname === LOGIN_PATH;

  const target = loading
    ? null
    : !session
      ? onLogin
        ? null
        : `${LOGIN_PATH}?next=${encodeURIComponent(pathname)}`
      : role && (onLogin || !canAccess(role, pathname))
        ? homeFor(role)
        : null;

  useEffect(() => {
    if (!target) return;
    // Just logged in: return to the page that sent them to /login, if their role allows it.
    if (onLogin && role) {
      const next = new URLSearchParams(window.location.search).get("next");
      if (next && next.startsWith("/") && !next.startsWith("//") && next !== LOGIN_PATH && canAccess(role, next)) {
        router.replace(next);
        return;
      }
    }
    router.replace(target);
  }, [target, router, onLogin, role]);

  if (onLogin && !session && !loading) return <>{children}</>;

  if (loading || target) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <Spinner label="Loading…" />
      </div>
    );
  }

  if (!role) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <Card className="w-full max-w-md p-8 text-center">
          <p className="text-[1.05rem] font-semibold text-ink">No access yet</p>
          <p className="mt-2 text-[0.9rem] text-ink-soft">
            {roleError
              ? `Could not read your role: ${roleError}`
              : `${session?.user.email ?? "This account"} has no role. Ask the owner to add you on the Users page.`}
          </p>
          <div className="mt-5 flex justify-center">
            <Button onClick={() => void signOut()}>
              <LogOut size={16} /> Log out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="min-w-0 flex-1 bg-canvas pb-20 md:pb-0">
        <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-6 md:px-8 md:py-8">
          <header className="mb-4 flex items-center justify-end gap-3 print:hidden">
            <span className="truncate text-[0.82rem] text-ink-soft">
              {session?.user.email} · <span className="capitalize">{role}</span>
            </span>
            <Button variant="ghost" className="px-3 py-1.5" onClick={() => void signOut()}>
              <LogOut size={15} /> Logout
            </Button>
          </header>
          {children}
        </div>
      </main>
      <MobileTabBar />
    </div>
  );
}
