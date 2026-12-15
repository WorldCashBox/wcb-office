import { expect, test } from "@playwright/test";

test("manual MCP token is scoped to the selected organization and displayed once", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "wcb_access", value: "fixture", url: baseURL! }]);
  const orgs = [
    { id: "a", slug: "first", name: "Первая", is_current: true },
    { id: "b", slug: "second", name: "Вторая", is_current: false },
  ];
  let created: Record<string, unknown> | undefined;
  await page.route("**/api/v1/**", route => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (value: unknown) => route.fulfill({ json: value });
    switch (url.pathname.slice(7)) {
      case "/auth/me": return json({ id: "employee", org_id: "first", role: "user", modules: ["board"], name: "Test", email: "test@example.invalid" });
      case "/auth/public-config": return json({ mcp_url: "https://example.invalid/api/v1/mcp" });
      case "/workspaces/current": return json({ active_role: null, roles: [], visible_modules: ["board"] });
      case "/organizations": return json(orgs);
      case "/mcp-credentials/permissions": return json({ account_id: "employee", scopes:
        url.searchParams.get("organization_id") === "a" ? ["clients:read"] : ["board:read", "board:write"] });
      case "/mcp-credentials":
        if (req.method() === "POST") {
          created = req.postDataJSON();
          return json({ token: "fixture-only" });
        }
        return json(created ? [{ ...created, id: "new", expires_at: "2099-01-01" }] : []);
      default: return json([]);
    }
  });
  await page.goto("/profile/mcp");
  await expect(page.getByLabel("Читать карточки")).not.toBeChecked();
  await page.locator("select").filter({ hasText: "Вторая" }).selectOption("b");
  await expect(page.getByLabel("Читать задачи")).toBeChecked();
  await expect(page.getByLabel("Создавать и изменять задачи")).not.toBeChecked();
  await expect(page.getByLabel(/Удалять/)).toHaveCount(0);
  await page.getByLabel("Название подключения").fill("Test agent");
  await page.getByLabel(/Срок действия в днях/).fill("7");
  await page.getByRole("button", { name: "Создать токен" }).click();
  await expect(page.getByLabel("Новый токен")).toHaveValue("fixture-only");
  expect(created).toEqual({ name: "Test agent", organization_id: "b", account_id: "employee",
    expires_in_days: 7, scopes: ["board:read"] });
  await page.getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(page.getByLabel("Новый токен")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Test agent" })).toBeVisible();
});
