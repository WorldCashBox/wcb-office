export type WorkspaceRole = {
  key: string; title: string; organization: string; full_access: boolean;
  permissions: Record<string, string[]>; organization_actions: string[];
  defaults: { modules: string[]; home: string; tasks_view: string; tasks_filter: string };
};
export type Workspace = { active_role: string | null; roles: WorkspaceRole[]; visible_modules: string[]; defaults: WorkspaceRole["defaults"] };
export type WorkspaceConfiguration = { version: number; roles: WorkspaceRole[]; assignments: Record<string, string[]> };
