import { Banknote, BookOpen, CalendarCheck, ClipboardList, FileText, FlaskConical, House, LayoutDashboard, Package, Ship, UserCog, type LucideIcon } from "lucide-react";
import { HOME_PATH, INVENTORY_MODULES, moduleFor, type Level, type ModuleKey } from "@/lib/auth";

export interface NavItem {
  /** null = owners only, except Home. */
  module: ModuleKey | null;
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  match: (p: string) => boolean;
}

export const NAV: NavItem[] = [
  { module: null, href: HOME_PATH, label: "Home", shortLabel: "Home", icon: House, match: (p) => p === HOME_PATH },
  { module: "costing", href: "/costing-hub", label: "Costing Hub", shortLabel: "Costing", icon: LayoutDashboard, match: (p) => moduleFor(p) === "costing" },
  { module: "attendance", href: "/attendance-salary/attendance", label: "Attendance", shortLabel: "Attendance", icon: CalendarCheck, match: (p) => moduleFor(p) === "attendance" },
  { module: "salary", href: "/attendance-salary", label: "Salary", shortLabel: "Salary", icon: Banknote, match: (p) => moduleFor(p) === "salary" },
  { module: "ledgers", href: "/ledgers", label: "Ledgers", shortLabel: "Ledgers", icon: BookOpen, match: (p) => moduleFor(p) === "ledgers" },
  { module: "formulae", href: "/formulae", label: "Formulae", shortLabel: "Formulae", icon: FlaskConical, match: (p) => moduleFor(p) === "formulae" },
  { module: "quotation", href: "/quotation", label: "Quotation", shortLabel: "Quotation", icon: FileText, match: (p) => moduleFor(p) === "quotation" },
  { module: "orders", href: "/orders", label: "Orders", shortLabel: "Orders", icon: ClipboardList, match: (p) => moduleFor(p) === "orders" },
  { module: "inventory", href: "/inventory", label: "Inventory", shortLabel: "Inventory", icon: Package, match: (p) => p === "/inventory" || p.startsWith("/inventory/") },
  { module: "trade", href: "/trade", label: "Import / Export", shortLabel: "Import / Export", icon: Ship, match: (p) => moduleFor(p) === "trade" },
  { module: null, href: "/users", label: "Users", shortLabel: "Users", icon: UserCog, match: (p) => p === "/users" || p.startsWith("/users/") },
];

/** Menu items a user may see. */
export function navFor(isOwner: boolean, can: (module: ModuleKey, level: Level) => boolean): NavItem[] {
  return NAV.filter((item) => {
    if (item.href === HOME_PATH) return true;
    if (item.module === "inventory") return INVENTORY_MODULES.some((m) => can(m, "view"));
    return item.module ? can(item.module, "view") : isOwner;
  }).map((item) =>
    // Without stock access, Inventory opens on the gate passes or utilizations.
    item.module === "inventory" && !can("inventory", "view") ? { ...item, href: can("inventory_gatepass", "view") ? "/inventory/gate-in" : "/inventory/utilization" } : item,
  );
}
