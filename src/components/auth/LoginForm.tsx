"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { KeyRound, Loader2, Mail, ShieldCheck } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Mode = "password" | "magic_link";

function CallbackErrorNotice() {
  const searchParams = useSearchParams();
  if (searchParams.get("error") !== "magic_link") return null;
  return (
    <p className="mb-4 rounded-md border border-signal-crimson/40 bg-signal-crimson/10 px-3 py-2 text-xs text-signal-crimson">
      That sign-in link is invalid or expired. Request a new one.
    </p>
  );
}
type Notice = { kind: "error" | "info"; text: string } | null;

export function LoginForm() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setNotice(null);
    const supabase = getSupabaseBrowserClient();

    if (mode === "password") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setNotice({ kind: "error", text: error.message });
        setPending(false);
        return;
      }
      router.replace("/");
      router.refresh();
      return;
    }

    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setPending(false);
    // iOS Home Screen apps keep their own cookie jar; a link tapped in Mail signs in Safari instead.
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    setNotice(
      error
        ? { kind: "error", text: error.message }
        : {
            kind: "info",
            text: standalone
              ? `Magic link sent to ${email}, but it will open in Safari, not this installed app. Use Password sign-in here.`
              : `Magic link sent to ${email}. Open it in this browser.`,
          },
    );
  }

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-signal-emerald/40 bg-signal-emerald/10 shadow-[0_0_30px_rgba(16,185,129,0.25)]">
          <ShieldCheck className="h-6 w-6 text-signal-emerald" />
        </div>
        <h1 className="font-mono text-xl font-semibold tracking-[0.3em] text-ink">STRATT HQ</h1>
        <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.25em] text-ink-faint">
          Flight Deck v1.0 - Owner Access
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-line bg-panel/80 p-6 shadow-2xl backdrop-blur"
      >
        <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg border border-line bg-obsidian p-1">
          {(
            [
              { id: "password", label: "Password", icon: KeyRound },
              { id: "magic_link", label: "Magic Link", icon: Mail },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setNotice(null);
              }}
              className={`flex items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                mode === id
                  ? "bg-panel-raised text-signal-cyan"
                  : "text-ink-dim hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ink-faint">
          Email
        </label>
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mb-4 w-full rounded-md border border-line bg-obsidian px-3 py-2 text-sm text-ink outline-none transition focus:border-signal-cyan/60 focus:ring-2 focus:ring-signal-cyan/20"
        />

        {mode === "password" && (
          <>
            <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-ink-faint">
              Password
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mb-4 w-full rounded-md border border-line bg-obsidian px-3 py-2 text-sm text-ink outline-none transition focus:border-signal-cyan/60 focus:ring-2 focus:ring-signal-cyan/20"
            />
          </>
        )}

        {!notice && (
          <Suspense fallback={null}>
            <CallbackErrorNotice />
          </Suspense>
        )}

        {notice && (
          <p
            className={`mb-4 rounded-md border px-3 py-2 text-xs ${
              notice.kind === "error"
                ? "border-signal-crimson/40 bg-signal-crimson/10 text-signal-crimson"
                : "border-signal-cyan/40 bg-signal-cyan/10 text-signal-cyan"
            }`}
          >
            {notice.text}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="flex w-full items-center justify-center gap-2 rounded-md bg-signal-emerald px-3 py-2 text-sm font-semibold text-obsidian transition hover:bg-signal-emerald/90 disabled:opacity-60"
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {mode === "password" ? "Sign in" : "Send magic link"}
        </button>
      </form>
    </div>
  );
}
