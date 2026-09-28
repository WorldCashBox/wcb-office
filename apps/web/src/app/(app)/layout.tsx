"use client";

import type { ReactNode } from "react";
import { Shell } from "@/components/Shell";

/** Persistent Office chrome — nested page Shells only update title/topbar. */
export default function AppShellLayout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}
