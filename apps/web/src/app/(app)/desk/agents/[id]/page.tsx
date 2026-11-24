"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

export default function AgentRedirectPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  useEffect(() => {
    router.replace(`/desk/staff/${params.id}`);
  }, [router, params.id]);
  return <p className="page-sub">Переход…</p>;
}
