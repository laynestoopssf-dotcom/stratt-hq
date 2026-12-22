"use client";

import { useState } from "react";
import { Check, Copy, ShieldAlert } from "lucide-react";

export function OwnerPendingBanner({ userId, email }: { userId: string; email: string }) {
  const [copied, setCopied] = useState(false);
  const sql = `insert into public.stratt_owners (user_id)\nvalues ('${userId}')\non conflict (user_id) do nothing;`;

  async function copy() {
    await navigator.clipboard.writeText(sql);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="mx-auto max-w-2xl rounded-xl border border-signal-gold/40 bg-signal-gold/5 p-6">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-signal-gold" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-signal-gold">Owner Whitelist Pending</h2>
          <p className="mt-1 text-sm text-ink-dim">
            You are signed in as <span className="text-ink">{email}</span>, but this account is not
            in <code className="font-mono text-ink">public.stratt_owners</code>. Row Level Security
            hides every vault until it is whitelisted.
          </p>

          <dl className="mt-4 rounded-md border border-line bg-obsidian px-3 py-2">
            <dt className="font-mono text-[10px] uppercase tracking-wider text-ink-faint">user.id</dt>
            <dd className="mt-0.5 break-all font-mono text-sm text-ink">{userId}</dd>
          </dl>

          <p className="mt-4 text-xs text-ink-dim">Run this once in the Supabase SQL editor, then reload:</p>
          <div className="relative mt-2">
            <pre className="overflow-x-auto rounded-md border border-line bg-obsidian p-3 pr-10 font-mono text-xs text-ink-dim">
              {sql}
            </pre>
            <button
              type="button"
              onClick={copy}
              className="absolute top-2 right-2 rounded p-1 text-ink-faint hover:bg-panel-raised hover:text-ink"
              aria-label="Copy SQL"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-signal-emerald" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
