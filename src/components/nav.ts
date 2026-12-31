import { Banknote, BookOpen, CalendarCheck, ClipboardList, FileText, FlaskConical, LayoutDashboard, Package, UserCog, type LucideIcon } from "lucide-react";
import { moduleFor, type Level, type ModuleKey } from "@/lib/auth";

export interface NavItem {
  /** null = owners only. */
  module: ModuleKey | null;
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  match: (p: string) => boolean;
}

export const NAV: NavItem[] = [
  { module: "costing", href: "/costing-hub", label: "Costing Hub", shortLabel: "Costing", icon: LayoutDashboard, match: (p) => moduleFor(p) === "costing" },
  { module: "attendance", href: "/attendance-salary/attendance", label: "Attendance", shortLabel: "Attendance", icon: CalendarCheck, match: (p) => moduleFor(p) === "attendance" },
  { module: "salary", href: "/attendance-salary", label: "Salary", shortLabel: "Salary", icon: Banknote, match: (p) => moduleFor(p) === "salary" },
  { module: "ledgers", href: "/ledgers", label: "Ledgers", shortLabel: "Ledgers", icon: BookOpen, match: (p) => moduleFor(p) === "ledgers" },
  { module: "formulae", href: "/formulae", label: "Formulae", shortLabel: "Formulae", icon: FlaskConical, match: (p) => moduleFor(p) === "formulae" },
  { module: "quotation", href: "/quotation", label: "Quotation", shortLabel: "Quotation", icon: FileText, match: (p) => moduleFor(p) === "quotation" },
  { module: "orders", href: "/orders", label: "Orders", shortLabel: "Orders", icon: ClipboardList, match: (p) => moduleFor(p) === "orders" },
  { module: "inventory", href: "/inventory", label: "Inventory", shortLabel: "Inventory", icon: Package, match: (p) => moduleFor(p) === "inventory" },
  { module: null, href: "/users", label: "Users", shortLabel: "Users", icon: UserCog, match: (p) => p === "/users" || p.startsWith("/users/") },
];

/** Menu items a user may see. */
export function navFor(isOwner: boolean, can: (module: ModuleKey, level: Level) => boolean): NavItem[] {
  return NAV.filter((item) => (item.module ? can(item.module, "view") : isOwner));
}
