"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookMarked, Brain, GitPullRequest, LogOut, Network } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { MemoryDrawer } from "@/components/memory/MemoryDrawer";
import { ExecutiveOrgDrawer } from "@/components/org/ExecutiveOrgDrawer";
import { RelayDrawer } from "@/components/relay/RelayDrawer";
import { WebhookSimulator } from "@/components/simulator/WebhookSimulator";
import { WikiDrawer } from "@/components/wikis/WikiDrawer";
import { BottomTabBar } from "./BottomTabBar";
import { NAV_LINKS, isActiveLink } from "./navLinks";

/** 44px icon targets on phones; labelled compact buttons from xl up. */
const TRIGGER =
  "flex h-11 w-11 items-center justify-center gap-2 rounded-md text-ink-dim transition md:h-auto md:w-auto md:border md:border-line md:px-3 md:py-1.5 md:text-xs";

export function TopNav({ email, isOwner }: { email: string; isOwner: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [panel, setPanel] = useState<"org" | "relay" | "wikis" | "memory" | null>(null);

  async function signOut() {
    await getSupabaseBrowserClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line bg-obsidian/85 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="flex h-14 items-center gap-1.5 px-2 sm:gap-4 sm:px-4 lg:px-6">
          <Link href="/" className="flex min-h-11 shrink-0 items-center gap-2 pl-1">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal-emerald opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-signal-emerald" />
            </span>
            <span className="font-mono text-[11px] font-semibold tracking-[0.2em] text-ink max-[389px]:hidden sm:text-sm sm:tracking-[0.3em]">
              STRATT HQ
            </span>
            <span className="hidden font-mono text-[10px] tracking-widest text-ink-faint 2xl:inline">FLIGHT DECK v1.0</span>
          </Link>

          {isOwner && (
            <nav aria-label="Primary" className="hidden items-center gap-0.5 md:flex">
              {NAV_LINKS.map(({ href, label, icon: Icon }) => {
                const active = isActiveLink(pathname, href);
                return (
                  <Link
                    key={href}
                    href={href}
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    title={label}
                    className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      active ? "bg-panel-raised text-signal-cyan" : "text-ink-dim hover:bg-panel hover:text-ink"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">{label}</span>
                  </Link>
                );
              })}
            </nav>
          )}

          <div className="ml-auto flex items-center md:gap-2">
            {isOwner && (
              <>
                <WebhookSimulator />
                <button
                  type="button"
                  onClick={() => setPanel("memory")}
                  aria-label="Executive Memory"
                  className={`${TRIGGER} hover:border-signal-indigo/50 hover:text-signal-indigo`}
                >
                  <Brain className="h-4 w-4 md:h-3.5 md:w-3.5" />
                  <span className="hidden xl:inline">Memory</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("wikis")}
                  aria-label="Brand Wikis"
                  className={`${TRIGGER} hover:border-signal-indigo/50 hover:text-signal-indigo`}
                >
                  <BookMarked className="h-4 w-4 md:h-3.5 md:w-3.5" />
                  <span className="hidden xl:inline">Wikis</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("org")}
                  aria-label="Executive Org"
                  className={`${TRIGGER} hover:border-signal-emerald/50 hover:text-signal-emerald`}
                >
                  <Network className="h-4 w-4 md:h-3.5 md:w-3.5" />
                  <span className="hidden xl:inline">Executive Org</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPanel("relay")}
                  aria-label="Stratt to Q Relay"
                  className={`${TRIGGER} hover:border-signal-cyan/50 hover:text-signal-cyan`}
                >
                  <GitPullRequest className="h-4 w-4 md:h-3.5 md:w-3.5" />
                  <span className="hidden xl:inline">Q Relay</span>
                </button>
              </>
            )}
            <span className="hidden max-w-48 truncate font-mono text-[11px] text-ink-faint 2xl:inline">{email}</span>
            <button
              type="button"
              onClick={signOut}
              className="flex h-11 w-11 items-center justify-center rounded-md text-ink-faint transition hover:bg-panel hover:text-ink md:h-auto md:w-auto md:p-2"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {isOwner && <BottomTabBar />}
      <ExecutiveOrgDrawer open={panel === "org"} onClose={() => setPanel(null)} />
      <RelayDrawer open={panel === "relay"} onClose={() => setPanel(null)} />
      <WikiDrawer open={panel === "wikis"} onClose={() => setPanel(null)} />
      <MemoryDrawer open={panel === "memory"} onClose={() => setPanel(null)} />
    </>
  );
}
