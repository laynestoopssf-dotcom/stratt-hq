import type { Json } from "@/types/database";

export function JsonBlock({ value }: { value: Json }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-line bg-obsidian p-3 font-mono text-xs leading-relaxed text-ink-dim">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
