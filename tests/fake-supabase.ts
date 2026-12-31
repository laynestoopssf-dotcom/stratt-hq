// Minimal in-memory stand-in for the supabase-js query builder: just the filters, updates, and terminal calls
// the Centravity sender uses. Rows are plain objects; `updated_at` is bumped on every update.
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;

class Query implements PromiseLike<{ data: unknown; error: null; count: number | null }> {
  private filters: Filter[] = [];
  private sorts: { column: string; ascending: boolean }[] = [];
  private max: number | null = null;
  private mode: "select" | "update" | "insert" = "select";
  private patch: Row = {};
  private inserted: Row[] = [];
  private returning = false;
  private singleMode: "single" | "maybe" | null = null;
  private wantCount = false;
  private head = false;

  constructor(private readonly rows: Row[]) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    if (this.mode === "select") {
      this.wantCount = Boolean(options?.count);
      this.head = Boolean(options?.head);
    } else this.returning = true;
    return this;
  }
  update(patch: Row, options?: { count?: string }) {
    this.mode = "update";
    this.patch = patch;
    this.wantCount = Boolean(options?.count);
    return this;
  }
  insert(values: Row | Row[]) {
    this.mode = "insert";
    this.inserted = Array.isArray(values) ? values : [values];
    return this;
  }
  eq(column: string, value: unknown) {
    const [field, key] = column.split("->>");
    this.filters.push((row) => (key ? (row[field] as Row | null)?.[key] : row[column]) === value);
    return this;
  }
  gt(column: string, value: number | string) {
    this.filters.push((row) => (row[column] as number | string) > value);
    return this;
  }
  gte(column: string, value: number | string) {
    this.filters.push((row) => row[column] !== null && (row[column] as number | string) >= value);
    return this;
  }
  lte(column: string, value: number | string) {
    this.filters.push((row) => row[column] !== null && (row[column] as number | string) <= value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.sorts.push({ column, ascending: options?.ascending ?? true });
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  maybeSingle() {
    this.singleMode = "maybe";
    return this;
  }
  single() {
    this.singleMode = "single";
    return this;
  }

  private run() {
    if (this.mode === "insert") {
      const now = new Date().toISOString();
      const added = this.inserted.map((row) => ({ id: randomUUID(), created_at: now, updated_at: now, ...row }));
      this.rows.push(...added);
      return this.finish(added);
    }
    let matched = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.mode === "update") {
      const now = new Date().toISOString();
      for (const row of matched) Object.assign(row, structuredClone(this.patch), { updated_at: now });
      return this.finish(this.returning ? matched : null, matched.length);
    }
    for (const { column, ascending } of [...this.sorts].reverse()) {
      matched = [...matched].sort((a, b) => {
        const left = a[column] as string | number;
        const right = b[column] as string | number;
        return (left < right ? -1 : left > right ? 1 : 0) * (ascending ? 1 : -1);
      });
    }
    if (this.max !== null) matched = matched.slice(0, this.max);
    return this.finish(this.head ? null : matched, matched.length);
  }

  private finish(data: Row[] | null, count: number | null = null) {
    const copy = data && structuredClone(data);
    const value = this.singleMode ? (copy?.[0] ?? null) : copy;
    return { data: value, error: null, count: this.wantCount ? count : null };
  }

  then<A = { data: unknown; error: null; count: number | null }, B = never>(
    onFulfilled?: ((value: { data: unknown; error: null; count: number | null }) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ) {
    return Promise.resolve().then(() => this.run()).then(onFulfilled, onRejected);
  }
}

export function fakeSupabase() {
  const tables: Record<string, Row[]> = { task_queue: [], pipeline_deals: [], outreach_emails: [] };
  const client = {
    tables,
    from(table: string) {
      tables[table] ??= [];
      return new Query(tables[table]);
    },
  };
  return client;
}
