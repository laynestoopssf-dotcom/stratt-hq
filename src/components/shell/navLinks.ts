import { BarChart3, BookOpenCheck, Bot, LayoutDashboard, TrendingUp } from "lucide-react";

/** Primary pages: the desktop top bar and the phone bottom tab bar render the same list. */
export const NAV_LINKS = [
  { href: "/", label: "Flight Deck", short: "Deck", icon: LayoutDashboard },
  { href: "/pipelines", label: "Pipelines", short: "Pipelines", icon: TrendingUp },
  { href: "/agents", label: "Agents", short: "Agents", icon: Bot },
  { href: "/analytics", label: "Analytics", short: "Analytics", icon: BarChart3 },
  { href: "/kdp", label: "KDP Studio", short: "KDP", icon: BookOpenCheck },
] as const;

export function isActiveLink(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
