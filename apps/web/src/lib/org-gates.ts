/** Client-side WCB org / module gates (must match API tenant_gates). */

export const CONTENT_PILOT_ORGS = new Set(["msa-auto", "org"]);

export function isWcbOrg(orgId: string | null | undefined): boolean {
  return (orgId || "").trim() === "wcb";
}

export function isContentPilotOrg(orgId: string | null | undefined): boolean {
  return CONTENT_PILOT_ORGS.has((orgId || "").trim());
}

export type MeLike = {
  org_id?: string | null;
  role?: string | null;
  modules?: string[] | null;
};

export function requireWcbAdmin(me: MeLike | null | undefined): boolean {
  return !!me && isWcbOrg(me.org_id) && me.role === "admin";
}

export function requireWcbOps(me: MeLike | null | undefined): boolean {
  return (
    !!me &&
    isWcbOrg(me.org_id) &&
    (me.role === "admin" || me.role === "integrator" || me.role === "manager")
  );
}

export function hasModule(me: MeLike | null | undefined, moduleId: string): boolean {
  const mods = me?.modules;
  return Array.isArray(mods) && mods.includes(moduleId);
}

/** Dogfood modules: external orgs never get them (API assert_wcb_org). */
export function canAccessDogfoodModule(me: MeLike | null | undefined, moduleId: string): boolean {
  return isWcbOrg(me?.org_id) && hasModule(me, moduleId);
}

/**
 * Content Hub visibility — same rule as dashboard modules API + sidebar JWT grant:
 * wcb or CONTENT_PILOT_ORGS with explicit content grant.
 */
export function canAccessContent(me: MeLike | null | undefined): boolean {
  if (!hasModule(me, "content")) return false;
  return isWcbOrg(me?.org_id) || isContentPilotOrg(me?.org_id);
}
