/** Given name for chrome (topbar). Prefers `first_name`; else «Фамилия Имя …» → Имя. */
export function topbarGivenName(user: {
  first_name?: string | null;
  name?: string | null;
  email?: string | null;
}): string {
  const first = (user.first_name || "").trim();
  if (first) return first;
  const parts = (user.name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return parts[1];
  if (parts.length === 1) return parts[0];
  return (user.email || "").trim();
}
