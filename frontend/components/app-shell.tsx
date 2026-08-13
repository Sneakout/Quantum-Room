"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOutButton } from "@/components/sign-out-button";
import { navigationForRole, type NavigationKey, type OrganizationRole } from "@/lib/access-control";

type AppShellProps = {
  children: React.ReactNode;
  displayName: string;
  role: OrganizationRole;
  organizationName: string;
};

const navigation = [
  { key:"today" as NavigationKey,label: "Today", href: "/home", icon: "⌂" },
  { key:"meetings" as NavigationKey,label: "Meetings", href: "/meetings", icon: "▦" },
  { key:"actions" as NavigationKey,label: "Actions", href: "/actions", icon: "✓" },
  { key:"memory" as NavigationKey,label: "Memory", href: "/memory", icon: "◎" },
  { key:"assistant" as NavigationKey,label: "My agents", href: "/assistant", icon: "✦" },
  { key:"feedback" as NavigationKey,label: "Pilot feedback", href: "/pilot-feedback", icon: "♡" },
  { key:"insights" as NavigationKey,label: "Insights", href: "/insights", icon: "↗" },
  { key:"enterprise" as NavigationKey,label: "Enterprise", href: "/admin/enterprise", icon: "⌘" },
  { key:"pilot" as NavigationKey,label: "Pilot control", href: "/admin/pilot", icon: "◉" },
  { key:"hierarchy" as NavigationKey,label: "Hierarchy", href: "/admin/hierarchy", icon: "⌘" },
  { key:"agents" as NavigationKey,label: "Agents", href: "/admin/agents", icon: "✦" },
  { key:"approvals" as NavigationKey,label: "Approvals", href: "/admin/agents/approvals", icon: "◇" },
  { key:"agent_activity" as NavigationKey,label: "Agent activity", href: "/admin/agents/activity", icon: "≋" },
  { key:"people" as NavigationKey,label: "People", href: "/people", icon: "○" },
];

export function AppShell({ children, displayName, role, organizationName }: AppShellProps) {
  const pathname = usePathname();
  const permittedNavigation = new Set(navigationForRole(role));
  const activeNavigation = navigation
    .filter(item=>permittedNavigation.has(item.key) && (pathname===item.href || (item.href!=="/home" && pathname.startsWith(`${item.href}/`))))
    .sort((a,b)=>b.href.length-a.href.length)[0]?.key;
  const initials = displayName
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const visibleNavigation = navigation.filter(item=>permittedNavigation.has(item.key));
  const workspaceNavigation = visibleNavigation.filter(item=>["today","meetings","actions","memory","assistant","feedback","insights"].includes(item.key));
  const organizationNavigation = visibleNavigation.filter(item=>!["today","meetings","actions","memory","assistant","feedback","insights"].includes(item.key));
  const renderItems = (items: typeof navigation) => items.map((item) => (
    <Link className={activeNavigation === item.key ? "nav-item active" : "nav-item"} href={item.href} key={item.label}><i aria-hidden="true">{item.icon}</i><span>{item.label}</span></Link>
  ));

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link className="sidebar-brand" href="/home">
          <span className="brand-mark">Q</span>
          <div>
            <strong>Quantum Room</strong>
            <span>Intelligence workspace</span>
          </div>
        </Link>

        <nav className="primary-nav" aria-label="Primary navigation">
          <section><span className="nav-group-label">Workspace</span>{renderItems(workspaceNavigation)}</section>
          {organizationNavigation.length ? <section><span className="nav-group-label">Organization controls</span>{renderItems(organizationNavigation)}</section> : null}
        </nav>

        <div className="sidebar-manifesto">
          <span>Meeting principle</span>
          <p>Nothing becomes memory until a person confirms it.</p>
        </div>

        <div className="sidebar-user">
          <div className="user-avatar">{initials}</div>
          <div>
            <strong>{displayName}</strong>
            <span>{organizationName} · {role.replaceAll("_"," ")}</span>
          </div>
          <SignOutButton />
        </div>
      </aside>

      <div className="mobile-appbar">
        <Link className="brand" href="/home">
          <span className="brand-mark">Q</span>
          Quantum Room
        </Link>
        <div className="user-avatar">{initials}</div>
      </div>

      <main className="product-main">{children}</main>
    </div>
  );
}
