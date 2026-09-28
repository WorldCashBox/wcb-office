import { redirect } from "next/navigation";

type SearchParams = Record<string, string | string[] | undefined>;

export default function BoardRedirectPage({ searchParams }: { searchParams: SearchParams }) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") qs.set(key, value);
    else if (Array.isArray(value)) {
      for (const item of value) qs.append(key, item);
    }
  }
  const query = qs.toString();
  redirect(query ? `/tasks?${query}` : "/tasks");
}
