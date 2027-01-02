"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { ADD_MODULES, MODULES, cleanPermissions, useAuth, type Level, type ModuleKey, type Permissions, type Role, type UserRoleRow } from "@/lib/auth";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Button, Card, ErrorNote, Field, PageHeader, SectionHeading, Spinner, SuccessNote } from "@/components/ui";

type Preset = "owner" | "staff" | "payroll" | "view" | "gatepass" | "store" | "trade" | "custom";

const everything = (level: Level): Permissions => Object.fromEntries(MODULES.map((m) => [m.key, level]));

/** Presets fill the grid; "Custom" keeps whatever the grid shows. */
const PRESETS: { value: Preset; label: string; permissions?: Permissions }[] = [
  { value: "owner", label: "Owner", permissions: everything("edit") },
  { value: "staff", label: "Staff", permissions: { attendance: "edit" } },
  { value: "payroll", label: "Payroll", permissions: { attendance: "edit", salary: "edit" } },
  { value: "view", label: "View everything", permissions: everything("view") },
  { value: "gatepass", label: "Gatepass only", permissions: { inventory_gatepass: "add" } },
  {
    value: "store",
    label: "Store keeper",
    permissions: { inventory: "edit", inventory_gatepass: "edit", inventory_utilization: "edit" },
  },
  { value: "trade", label: "Trade clerk", permissions: { trade: "add" } },
  { value: "custom", label: "Custom" },
];

interface Access {
  preset: Preset;
  permissions: Permissions;
}

const same = (a: Permissions, b: Permissions) => MODULES.every((m) => a[m.key] === b[m.key]);

function accessOf(r: UserRoleRow): Access {
  if (r.role === "owner") return { preset: "owner", permissions: everything("edit") };
  const permissions = cleanPermissions(r.permissions);
  const match = PRESETS.find((p) => p.value !== "owner" && p.permissions && same(p.permissions, permissions));
  return { preset: match?.value ?? "custom", permissions };
}

/** Presets without a role of their own are stored as a custom role. */
const roleOf = (preset: Preset): Role => (preset === "owner" || preset === "staff" || preset === "payroll" ? preset : "custom");
const presetLabel = (preset: Preset) => PRESETS.find((p) => p.value === preset)!.label;

/**
 * A separate client that never stores a session, so signing up a new user
 * does not sign the owner out of their own session.
 */
function signupClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "manza-user-signup" },
  });
}

const USER_COLUMNS = "user_id, email, role, permissions, created_at";

/** Owner only (the app shell redirects everyone else away). Add users and set what each can open. */
export default function UsersPage() {
  const { session } = useAuth();
  const [rows, setRows] = useState<UserRoleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ email: string; password: string; preset: Preset }>({ email: "", password: "", preset: "staff" });
  /** Unsaved access changes, by user id. */
  const [drafts, setDrafts] = useState<Record<string, Access>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  // The form for a new user holds a password, so it has no draft.
  const draft = useFormDraft("user-access", drafts, setDrafts, { active: !!rows });

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from("user_roles").select(USER_COLUMNS).order("email", { ascending: true });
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
      setError("That email is already added. Change its access in the list below.");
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
      setError("That email is already registered in Supabase Auth, so its id cannot be read here. Add its access from the Supabase dashboard.");
      return;
    }
    const { error: roleErr } = await supabase.from("user_roles").insert({
      user_id: data.user.id,
      email,
      role: roleOf(form.preset),
      permissions: PRESETS.find((p) => p.value === form.preset)?.permissions ?? {},
    });
    setBusy(false);
    if (roleErr) {
      setError(`User created, but setting the access failed: ${roleErr.message}`);
      return;
    }
    setNotice(
      data.session
        ? `${email} added as ${presetLabel(form.preset)}. They can log in now.`
        : `${email} added as ${presetLabel(form.preset)}. They must confirm their email before logging in.`,
    );
    setForm({ email: "", password: "", preset: "staff" });
    await load();
  }

  function setAccess(userId: string, access: Access) {
    setNotice(null);
    setDrafts((d) => ({ ...d, [userId]: access }));
  }

  function setLevel(r: UserRoleRow, module: ModuleKey, level: Level | "") {
    const permissions = { ...(drafts[r.user_id] ?? accessOf(r)).permissions };
    if (level) permissions[module] = level;
    else delete permissions[module];
    setAccess(r.user_id, { preset: "custom", permissions });
  }

  async function saveAccess(r: UserRoleRow) {
    const access = drafts[r.user_id];
    if (!access) return;
    if (r.user_id === session?.user.id && access.preset !== "owner") {
      setError("You cannot remove your own owner role.");
      return;
    }
    setSavingId(r.user_id);
    setError(null);
    setNotice(null);
    // .single() turns an update that changed no row into an error.
    const { data: saved, error: err } = await supabase
      .from("user_roles")
      .update({ role: roleOf(access.preset), permissions: access.permissions })
      .eq("user_id", r.user_id)
      .select(USER_COLUMNS)
      .single();
    setSavingId(null);
    if (err) {
      setError(err.message);
      return;
    }
    setRows((list) => (list ?? []).map((x) => (x.user_id === r.user_id ? (saved as UserRoleRow) : x)));
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => id !== r.user_id)));
    setNotice(`Access saved for ${r.email}. It applies the next time they open or refresh the app.`);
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
          <Field label="Access" hint={form.preset === "custom" ? "Starts with no access. Set it in the list below." : undefined}>
            <select className="field" value={form.preset} onChange={(e) => setForm((f) => ({ ...f, preset: e.target.value as Preset }))}>
              {PRESETS.map((r) => (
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

      <SectionHeading title="Users and access" description="Choose a preset or set each module, then save." />
      <DraftBanner draft={draft} />
      {!rows ? (
        error ? null : <Spinner label="Loading users…" />
      ) : (
        <div className="flex flex-col gap-4">
          {rows.map((r) => {
            const access = drafts[r.user_id] ?? accessOf(r);
            const isSelf = r.user_id === session?.user.id;
            return (
              <Card key={r.user_id} className="p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 break-all font-medium text-ink">
                    {r.email}
                    {isSelf ? <span className="ml-2 text-[0.8rem] font-normal text-ink-soft">(you)</span> : null}
                  </p>
                  <div className="flex items-start gap-2">
                    <div>
                      <select
                        className="field w-[11rem]"
                        value={access.preset}
                        disabled={isSelf}
                        onChange={(e) => {
                          const preset = PRESETS.find((p) => p.value === e.target.value)!;
                          setAccess(r.user_id, { preset: preset.value, permissions: preset.permissions ?? access.permissions });
                        }}
                        aria-label={`Preset for ${r.email}`}
                      >
                        {PRESETS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      {!isSelf && access.preset !== "custom" ? (
                        <p className="mt-1 max-w-[11rem] text-[0.75rem] text-ink-soft">Changing a module makes this user Custom</p>
                      ) : null}
                    </div>
                    <Button
                      variant="primary"
                      disabled={!drafts[r.user_id] || savingId === r.user_id}
                      onClick={() => void saveAccess(r)}
                    >
                      {savingId === r.user_id ? "Saving…" : "Save"}
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {MODULES.map((m) => (
                    <Field key={m.key} label={m.label}>
                      <select
                        className="field"
                        value={access.permissions[m.key] ?? ""}
                        disabled={isSelf}
                        onChange={(e) => setLevel(r, m.key, e.target.value as Level | "")}
                      >
                        <option value="">No access</option>
                        <option value="view">View only</option>
                        {ADD_MODULES.includes(m.key) ? <option value="add">Add only</option> : null}
                        <option value="edit">Full edit</option>
                      </select>
                    </Field>
                  ))}
                </div>
              </Card>
            );
          })}
          {rows.length === 0 ? <p className="py-8 text-center text-[0.9rem] text-ink-soft">No users yet.</p> : null}
        </div>
      )}
    </>
  );
}
