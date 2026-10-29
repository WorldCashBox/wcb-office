import type { Metadata } from "next";

export const metadata: Metadata = { title: "Аналитика СБИС" };

export default function SbisModuleLayout({ children }: { children: React.ReactNode }) {
  return children;
}
