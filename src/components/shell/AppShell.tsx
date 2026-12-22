"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { Loader2 } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { ToastProvider } from "@/components/ui/Toast";
import { TopNav } from "@/components/shell/TopNav";
import { OwnerPendingBanner } from "@/components/shell/OwnerPendingBanner";
import { SlaTelemetryBar } from "@/components/telemetry/SlaTelemetryBar";

type ShellState =
  | { status: "loading" }
  | { status: "ready"; user: User; isOwner: boolean };

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<ShellState>({ status: "loading" });

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let cancelled = false;

    async function load() {
      const { data } = await supabase.auth.getUser();
      if (!data.user) {
        router.replace("/login");
        return;
      }
      const { data: owner } = await supabase
        .from("stratt_owners")
        .select("user_id")
        .eq("user_id", data.user.id)
        .maybeSingle();
      if (!cancelled) {
        setState({ status: "ready", user: data.user, isOwner: Boolean(owner) });
      }
    }

    load();

    const { data: listener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") router.replace("/login");
    });

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [router]);

  const isOwner = state.status === "ready" && state.isOwner;

  // {children} is always rendered (hidden until the owner check passes) so Next.js
  // can validate the page segment for instant navigation. RLS still returns no rows to non-owners.
  return (
    <ToastProvider>
      <div className="flex min-h-dvh flex-col">
        {state.status === "loading" ? (
          <div className="flex flex-1 items-center justify-center gap-3 font-mono text-xs uppercase tracking-[0.25em] text-ink-faint">
            <Loader2 className="h-4 w-4 animate-spin text-signal-cyan" />
            Establishing uplink
          </div>
        ) : (
          <>
            <TopNav email={state.user.email ?? ""} isOwner={state.isOwner} />
            {state.isOwner ? (
              <SlaTelemetryBar />
            ) : (
              <div className="flex-1 px-4 py-10 lg:px-6">
                <OwnerPendingBanner userId={state.user.id} email={state.user.email ?? ""} />
              </div>
            )}
          </>
        )}
        <main
          hidden={!isOwner}
          className="flex-1 px-3 pt-4 pb-[calc(4.75rem+env(safe-area-inset-bottom))] sm:px-4 sm:pt-5 md:pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:px-6"
        >
          {children}
        </main>
      </div>
    </ToastProvider>
  );
}
