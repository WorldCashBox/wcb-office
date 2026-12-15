export const MCP_CONFIG = "/api/v1/auth/public-config";
export const MCP_CREDENTIALS = "/api/v1/mcp-credentials";
export const MCP_OAUTH = "/api/v1/mcp-oauth";

export const scopeGroups = [
  { title: "Сайты", scopes: ["sites:catalog", "sites:edit", "sites:leads", "sites:status", "sites:chats"] },
  { title: "Клиенты", scopes: ["clients:read", "clients:write", "clients:delete"] },
  { title: "Задачи", scopes: ["board:read", "board:write", "board:delete"] },
] as const;

export type McpScope = (typeof scopeGroups)[number]["scopes"][number];

export const scopeLabel: Record<McpScope, string> = {
  "sites:catalog": "Читать каталог сайтов",
  "sites:edit": "Изменять черновики товаров (нужно чтение каталога)",
  "sites:leads": "Читать заявки и контакты",
  "sites:status": "Менять статус заявок",
  "sites:chats": "Читать переписку и имена из заявок",
  "clients:read": "Читать карточки",
  "clients:write": "Создавать и изменять карточки",
  "clients:delete": "Удалять карточки",
  "board:read": "Читать задачи",
  "board:write": "Создавать и изменять задачи",
  "board:delete": "Удалять задачи",
};

export type McpOrganization = {
  id: string;
  name: string;
  is_current: boolean;
};

export type McpConsent = {
  account_id: string;
  account_email: string;
  client_name: string;
  callback_host: string;
  access_days: number;
  organizations: (McpOrganization & { scopes: McpScope[] })[];
};

export type McpCredential = {
  id: string;
  name: string;
  scopes: McpScope[];
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
};
