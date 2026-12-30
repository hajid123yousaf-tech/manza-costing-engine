"use client";

import { useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { Button, Card, ErrorNote, Field } from "@/components/ui";

/**
 * Email + password sign-in. After a successful login the app shell sends the
 * user to their home page (owner: Costing Hub, staff: Attendance).
 */
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) setError(err.message === "Invalid login credentials" ? "Wrong email or password." : err.message);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <Card className="w-full max-w-sm p-8">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-ink text-[0.95rem] font-bold text-white">M</span>
          <span className="text-[1.1rem] font-semibold tracking-tight text-ink">Manza</span>
        </div>
        <h1 className="mb-1 text-[1.3rem] font-semibold text-ink">Log in</h1>
        <p className="mb-5 text-[0.88rem] text-ink-soft">Use the email and password the owner gave you.</p>
        {error ? <ErrorNote message={error} /> : null}
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Field label="Email">
            <input
              type="email"
              className="field"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              className="field"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Logging in…" : "Log in"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
