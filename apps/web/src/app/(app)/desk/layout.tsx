"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import "./desk.css";

export default function DeskLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === "/desk" || path.startsWith("/desk/crm")) return children;
  return <div className="desk-app">{children}</div>;
}
