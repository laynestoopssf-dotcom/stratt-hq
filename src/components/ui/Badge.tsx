import type { ReactNode } from "react";

type BadgeProps = {
  color: string;
  children: ReactNode;
  solid?: boolean;
  className?: string;
};

export function Badge({ color, children, solid = false, className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider ${className}`}
      style={{
        color: solid ? "#060912" : color,
        borderColor: `${color}66`,
        backgroundColor: solid ? color : `${color}1a`,
      }}
    >
      {children}
    </span>
  );
}
