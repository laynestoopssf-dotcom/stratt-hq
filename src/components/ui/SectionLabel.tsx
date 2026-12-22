import type { ReactNode } from "react";

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-2 font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-ink-faint">
      {children}
    </h3>
  );
}
