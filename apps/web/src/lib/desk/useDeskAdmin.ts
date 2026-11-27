"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshSession } from "@/lib/desk/api";
import { menuRole, normalizeRole } from "@/lib/desk/roles";

/** True only for an office administrator. Others are sent back to the pipeline. */
export function useDeskAdmin() {
  const router = useRouter();
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    refreshSession().then((session) => {
      if (normalizeRole(menuRole(session?.role)) !== "admin") {
        router.replace("/desk/crm/pipeline");
        return;
      }
      setAllowed(true);
    });
  }, [router]);

  return allowed;
}
