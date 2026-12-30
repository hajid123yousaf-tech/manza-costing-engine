"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { useAuth, type Role, type UserRoleRow } from "@/lib/auth";
import { Button, Card, ErrorNote, Field, PageHeader, SectionHeading, Spinner, SuccessNote } from "@/components/ui";

const ROLES: { value: Role; label: string }[] = [
  { value: "staff", label: "Staff — attendance page only" },
  { value: "payroll", label: "Payroll — Attendance & Salary" },
  { value: "owner", label: "Owner — every module" },
];

/**
 * A separate client that never stores a session, so signing up a new user
 * does not sign the owner out of their own session.
 */
function signupClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "manza-user-signup" },
  });
}

/** Owner only (the app shell redirects staff away). Add users and set their role. */
export default function UsersPage() {
  const { session } = useAuth();
  const [rows, setRows] = useState<UserRoleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ email: string; password: string; role: Role }>({ email: "", password: "", role: "staff" });

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from("user_roles").select("*").order("email", { ascending: true });
    if (err) {
      setError(err.message);
      return;
    }
    setRows((data ?? []) as UserRoleRow[]);
  }, []);

  useEffect(() => {
    void (async () => {
      await load();
    })();
  }, [load]);

  async function addUser() {
    const email = form.email.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      setError("Enter a valid email.");
      return;
    }
    if (form.password.length < 6) {
      setError("The password must be at least 6 characters.");
      return;
    }
    if (rows?.some((r) => r.email.toLowerCase() === email)) {
      setError("That email already has a role. Change it in the list below.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error: signErr } = await signupClient().auth.signUp({ email, password: form.password });
    if (signErr || !data.user) {
      setBusy(false);
      setError(signErr?.message ?? "Could not create the user.");
      return;
    }
    // Supabase returns a user with no identities when the email is already registered.
    if (data.user.identities && data.user.identities.length === 0) {
      setBusy(false);
      setError("That email is already registered in Supabase Auth, so its id cannot be read here. Add its role from the Supabase dashboard.");
      return;
    }
    const { error: roleErr } = await supabase.from("user_roles").insert({ user_id: data.user.id, email, role: form.role });
    setBusy(false);
    if (roleErr) {
      setError(`User created, but setting the role failed: ${roleErr.message}`);
      return;
    }
    setNotice(
      data.session
        ? `${email} added as ${form.role}. They can log in now.`
        : `${email} added as ${form.role}. They must confirm their email before logging in.`,
    );
    setForm({ email: "", password: "", role: "staff" });
    await load();
  }

  async function changeRole(r: UserRoleRow, role: Role) {
    if (r.user_id === session?.user.id && role !== "owner") {
      setError("You cannot remove your own owner role.");
      return;
    }
    setError(null);
    setNotice(null);
    const { error: err } = await supabase.from("user_roles").update({ role }).eq("user_id", r.user_id);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice(`${r.email} is now ${role}.`);
    await load();
  }

  return (
    <>
      <PageHeader title="Users" description="Add staff logins and set who can open what." />
      {error ? <ErrorNote message={error} /> : null}
      {notice ? <SuccessNote message={notice} /> : null}

      <Card className="mb-6 p-6">
        <SectionHeading title="Add a user" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Email">
            <input
              type="email"
              className="field"
              autoComplete="off"
              value={form.email}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </Field>
          <Field label="Password" hint="At least 6 characters. Give it to the user.">
            <input
              type="password"
              className="field"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
            />
          </Field>
          <Field label="Role">
            <select className="field" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as Role }))}>
              {ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="primary" disabled={busy} onClick={addUser}>
            {busy ? "Adding…" : "Add user"}
          </Button>
        </div>
      </Card>

      <SectionHeading title="Users and roles" />
      {!rows ? (
        error ? null : <Spinner label="Loading users…" />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[0.92rem]">
              <thead>
                <tr className="border-b border-hairline text-[0.8rem] font-medium text-ink-soft">
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.user_id} className="border-b border-hairline last:border-0">
                    <td className="px-4 py-2 font-medium text-ink">
                      {r.email}
                      {r.user_id === session?.user.id ? <span className="ml-2 text-[0.8rem] font-normal text-ink-soft">(you)</span> : null}
                    </td>
                    <td className="px-4 py-2">
                      <select
                        className="field max-w-[16rem]"
                        value={r.role}
                        disabled={r.user_id === session?.user.id}
                        onChange={(e) => void changeRole(r, e.target.value as Role)}
                        aria-label={`Role for ${r.email}`}
                      >
                        {ROLES.map((x) => (
                          <option key={x.value} value={x.value}>
                            {x.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="px-4 py-8 text-center text-[0.9rem] text-ink-soft">
                      No users yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
