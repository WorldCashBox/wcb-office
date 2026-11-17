export type WorkspaceRole = {
  key: string; title: string; organization: string; full_access: boolean;
  permissions: Record<string, string[]>; organization_actions: string[];
  defaults: { modules: string[]; home: string; tasks_view: string; tasks_filter: string };
};
export type Workspace = { active_role: string | null; roles: WorkspaceRole[]; visible_modules: string[]; defaults: WorkspaceRole["defaults"] };
export type WorkspaceConfiguration = { version: number; roles: WorkspaceRole[]; assignments: Record<string, string[]> };

export type ModuleOption = { id: string; label: string };

/** none: no access; read: view only; work: view and change (chat: view and reply); full: every action. */
export type Level = "none" | "read" | "work" | "full";

const EVERY_ACTION = ["read", "write", "manage", "secrets", "send"];

export function levelOf(actions: string[] | undefined): Level {
  if (!actions || actions.length === 0) return "none";
  if (EVERY_ACTION.every((a) => actions.includes(a))) return "full";
  if (actions.some((a) => a !== "read")) return "work";
  return "read";
}

export function actionsFor(module: string, level: Level): string[] {
  if (level === "none") return [];
  if (level === "read") return ["read"];
  if (level === "work") return module === "chat" ? ["read", "send"] : ["read", "write"];
  return [...EVERY_ACTION];
}

export function levelLabel(module: string, level: Level): string {
  if (level === "none") return "Нет доступа";
  if (level === "read") return "Только чтение";
  if (level === "work") return module === "chat" ? "Читает и отвечает" : "Читает и меняет";
  return "Полный";
}

export function levelsFor(role: WorkspaceRole | null, sections: string[]): Record<string, Level> {
  const out: Record<string, Level> = {};
  for (const id of sections) out[id] = levelOf(role?.permissions[id]);
  return out;
}

export function newRoleKey(): string {
  return `place-${Math.random().toString(16).slice(2, 10)}`;
}

export function peopleCount(config: WorkspaceConfiguration, key: string): number {
  return Object.values(config.assignments).filter((keys) => keys.includes(key)).length;
}

const DEPARTMENTS: Record<string, string> = {
  developer: "Отдел разработки",
  intern: "Отдел разработки",
  engineer: "Инженерный отдел",
  manager: "Отдел менеджеров",
  marketer: "Отдел маркетинга",
};

/** Mirrors the Tasks service: the board comes from the workspace key, unknown keys use development. */
export function departmentFor(key: string | null): string {
  return (key && DEPARTMENTS[key]) || "Отдел разработки";
}
