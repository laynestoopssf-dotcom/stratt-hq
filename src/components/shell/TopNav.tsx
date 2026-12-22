"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { GitPullRequest, LayoutDashboard, LogOut, Network, TrendingUp } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { ExecutiveOrgDrawer } from "@/components/org/ExecutiveOrgDrawer";
import { RelayDrawer } from "@/components/relay/RelayDrawer";
import { WebhookSimulator } from "@/components/simulator/WebhookSimulator";

const LINKS = [
  { href: "/", label: "Flight Deck", icon: LayoutDashboard },
  { href: "/pipelines", label: "Sales Pipelines", icon: TrendingUp },
] as const;

export function TopNav({ email, isOwner }: { email: string; isOwner: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [panel, setPanel] = useState<"org" | "relay" | null>(null);

  async function signOut() {
    await getSupabaseBrowserClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-obsidian/85 backdrop-blur">
      <div className="flex h-14 items-center gap-6 px-4 lg:px-6">
        <Link href="/" className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal-emerald opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-signal-emerald" />
          </span>
          <span className="font-mono text-sm font-semibold tracking-[0.3em] text-ink">STRATT HQ</span>
          <span className="hidden font-mono text-[10px] tracking-widest text-ink-faint sm:inline">
            FLIGHT DECK v1.0
          </span>
        </Link>

        {isOwner && (
          <nav className="flex items-center gap-1">
            {LINKS.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-panel-raised text-signal-cyan"
                      : "text-ink-dim hover:bg-panel hover:text-ink"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">{label}</span>
                </Link>
              );
            })}
          </nav>
        )}

        <div className="ml-auto flex items-center gap-2">
          {isOwner && (
            <>
              <WebhookSimulator />
              <button
                type="button"
                onClick={() => setPanel("org")}
                className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink-dim transition hover:border-signal-emerald/50 hover:text-signal-emerald"
              >
                <Network className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Executive Org</span>
              </button>
              <button
                type="button"
                onClick={() => setPanel("relay")}
                className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-xs text-ink-dim transition hover:border-signal-cyan/50 hover:text-signal-cyan"
              >
                <GitPullRequest className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Stratt &lt;-&gt; Q Relay</span>
              </button>
            </>
          )}
          <span className="hidden max-w-48 truncate font-mono text-[11px] text-ink-faint xl:inline">{email}</span>
          <button
            type="button"
            onClick={signOut}
            className="rounded-md p-2 text-ink-faint transition hover:bg-panel hover:text-ink"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ExecutiveOrgDrawer open={panel === "org"} onClose={() => setPanel(null)} />
      <RelayDrawer open={panel === "relay"} onClose={() => setPanel(null)} />
    </header>
  );
}
