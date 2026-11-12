/** Заявки инженерного отдела живут в проекте с этим названием. */
export const ENGINEERING_PROJECT = "Инженерный отдел";
export const CLIENT_FIELD = "Клиент";
export const OBJECT_FIELD = "Объект обслуживания";

/** Инженер видит только заявки отдела; руководство видит всё; остальные роли заявки отдела не видят. */
export function inRoleScope(activeRole: string | null, engineeringProjectId: string | undefined, projectIds: string[]): boolean {
  if (!engineeringProjectId) return true;
  const isEngineering = projectIds.includes(engineeringProjectId);
  if (activeRole === "engineer") return isEngineering;
  if (!activeRole || activeRole === "leader" || activeRole === "administrator") return true;
  return !isEngineering;
}
