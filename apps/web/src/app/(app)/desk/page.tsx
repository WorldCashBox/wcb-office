"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { refreshSession } from "@/lib/desk/api";
import { homePathForRole } from "@/lib/desk/roles";

export default function DeskHomePage() {
  const router = useRouter();

  useEffect(() => {
    refreshSession().then((session) => {
      router.replace(homePathForRole(session?.role));
    });
  }, [router]);

  return null;
}
