"use client";

import { useCallback, useEffect, useState } from "react";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Tables } from "@/types/database";

export type LiveTable =
  | "task_queue"
  | "pipeline_deals"
  | "sla_heartbeats"
  | "dev_handoffs"
  | "agent_cards"
  | "agent_runs"
  | "workspaces"
  | "brand_wikis"
  | "kdp_royalty_entries"
  | "kdp_book_projects"
  | "kdp_book_plates"
  | "outreach_emails"
  | "stratt_memories"
  | "voice_call_logs";

type Options<T extends LiveTable> = {
  orderBy: keyof Tables<T> & string;
  ascending?: boolean;
  realtime?: boolean;
  /** Initial select list; defaults to every column. Realtime payloads always carry the full row. */
  columns?: string;
  limit?: number;
};

type Identified = { id: string };

export function useRealtimeTable<T extends LiveTable>(table: T, options: Options<T>) {
  type Row = Tables<T>;
  const { orderBy, ascending = false, realtime = true, columns = "*", limit } = options;
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    let cancelled = false;

    const query = supabase.from(table).select(columns).order(orderBy, { ascending });
    (limit ? query.limit(limit) : query).then(({ data, error: queryError }) => {
      if (cancelled) return;
      if (queryError) setError(queryError.message);
      else setRows((data ?? []) as unknown as Row[]);
      setLoading(false);
    });

    if (!realtime) {
      return () => {
        cancelled = true;
      };
    }

    const channel = supabase
      .channel(`live:${table}:${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        (payload: RealtimePostgresChangesPayload<Identified>) => {
          setRows((current) => {
            if (payload.eventType === "DELETE") {
              const removedId = (payload.old as Partial<Identified>).id;
              return current.filter((row) => (row as Identified).id !== removedId);
            }
            const incoming = payload.new as unknown as Row;
            const incomingId = (incoming as Identified).id;
            const exists = current.some((row) => (row as Identified).id === incomingId);
            return exists
              ? current.map((row) => ((row as Identified).id === incomingId ? incoming : row))
              : [incoming, ...current];
          });
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [table, orderBy, ascending, realtime, columns, limit]);

  const patchLocal = useCallback((id: string, patch: Partial<Row>) => {
    setRows((current) =>
      current.map((row) => ((row as Identified).id === id ? { ...row, ...patch } : row)),
    );
  }, []);

  const upsertLocal = useCallback((incoming: Row) => {
    const incomingId = (incoming as Identified).id;
    setRows((current) =>
      current.some((row) => (row as Identified).id === incomingId)
        ? current.map((row) => ((row as Identified).id === incomingId ? incoming : row))
        : [incoming, ...current],
    );
  }, []);

  return { rows, loading, error, patchLocal, upsertLocal };
}
