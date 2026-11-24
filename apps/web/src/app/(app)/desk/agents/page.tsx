"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function AgentsRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/desk/staff");
  }, [router]);
  return <p className="page-sub">Переход к сотрудникам…</p>;
}
