"use client";

import { WorkspaceLive } from "@/components/desk/WorkspaceLive";
import { useDeskAdmin } from "@/lib/desk/useDeskAdmin";

export default function WorkspacePage() {
  const allowed = useDeskAdmin();
  if (!allowed) return null;
  return <WorkspaceLive visible />;
}
