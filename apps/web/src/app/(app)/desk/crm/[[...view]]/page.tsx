"use client";

import { DeskCrm } from "@/components/desk/DeskCrm";

export default function DeskCrmPage({ params }: { params: { view?: string[] } }) {
  const view = params.view?.[0] || "pipeline";
  return <DeskCrm view={view} />;
}
