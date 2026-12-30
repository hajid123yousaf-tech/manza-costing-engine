import { BookOpen, CalendarCheck, ClipboardList, FileText, FlaskConical, LayoutDashboard, UserCog, Users, type LucideIcon } from "lucide-react";
import { STAFF_HOME, type Role } from "@/lib/auth";

export interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  match: (p: string) => boolean;
}

export const NAV: NavItem[] = [
  {
    href: "/costing-hub",
    label: "Costing Hub",
    shortLabel: "Costing",
    icon: LayoutDashboard,
    match: (p) => p === "/costing-hub" || p.startsWith("/costing-hub/"),
  },
  {
    href: "/attendance-salary",
    label: "Attendance & Salary",
    shortLabel: "Attendance",
    icon: Users,
    match: (p) =>
      p === "/attendance-salary" || p.startsWith("/attendance-salary/"),
  },
  {
    href: "/ledgers",
    label: "Ledgers",
    shortLabel: "Ledgers",
    icon: BookOpen,
    match: (p) => p === "/ledgers" || p.startsWith("/ledgers/"),
  },
  {
    href: "/formulae",
    label: "Formulae",
    shortLabel: "Formulae",
    icon: FlaskConical,
    match: (p) => p === "/formulae" || p.startsWith("/formulae/"),
  },
];

/** Owner-only manual quotation. */
const QUOTATION_ITEM: NavItem = {
  href: "/quotation",
  label: "Quotation",
  shortLabel: "Quotation",
  icon: FileText,
  match: (p) => p === "/quotation" || p.startsWith("/quotation/"),
};

/** Owner-only customer orders. */
const ORDERS_ITEM: NavItem = {
  href: "/orders",
  label: "Orders",
  shortLabel: "Orders",
  icon: ClipboardList,
  match: (p) => p === "/orders" || p.startsWith("/orders/"),
};

/** Owner-only user management. */
const USERS_ITEM: NavItem = {
  href: "/users",
  label: "Users",
  shortLabel: "Users",
  icon: UserCog,
  match: (p) => p === "/users" || p.startsWith("/users/"),
};

/** Staff may open only the attendance page. */
const STAFF_ITEM: NavItem = {
  href: STAFF_HOME,
  label: "Attendance",
  shortLabel: "Attendance",
  icon: CalendarCheck,
  match: (p) => p === STAFF_HOME || p.startsWith(`${STAFF_HOME}/`),
};

/** Menu items a role may see. */
export function navFor(role: Role | null): NavItem[] {
  if (role === "owner") return [...NAV, QUOTATION_ITEM, ORDERS_ITEM, USERS_ITEM];
  if (role === "payroll") return NAV.filter((item) => item.href === "/attendance-salary");
  if (role === "staff") return [STAFF_ITEM];
  return [];
}
