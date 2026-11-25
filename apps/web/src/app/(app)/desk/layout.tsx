"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { refreshSession } from "@/lib/desk/api";
import { navGroupsForRole } from "@/lib/desk/roles";
import "./desk.css";

export default function DeskLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [role, setRole] = useState<string | undefined>("admin");

  useEffect(() => {
    refreshSession().then((session) => {
      if (session?.role) setRole(session.role);
    });
  }, []);

  const groups = navGroupsForRole(role);
  return (
    <div className="desk-app">
      <aside className="desk-nav">
        <div className="desk-nav-brand">Стол</div>
        {groups.map((group) => (
          <nav key={group.title || "main"} className={group.title ? "desk-nav-extra" : undefined}>
            {group.title ? <div className="desk-nav-label">{group.title}</div> : null}
            {group.items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link key={item.href} href={item.href} className={active ? "on" : ""}>
                  {item.label}
                </Link>
              );
            })}
          </nav>
        ))}
      </aside>
      <div className="desk-main">{children}</div>
    </div>
  );
}
