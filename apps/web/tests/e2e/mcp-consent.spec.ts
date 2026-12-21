import { expect, test } from "@playwright/test";

for (const viewport of [{ width: 360, height: 600 }, { width: 1024, height: 480 }]) {
  test(`MCP consent scrolls and preserves the chosen lifetime at ${viewport.width}px`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    await page.context().addCookies([{ name: "wcb_access", value: "fixture", url: baseURL! }]);
    let decision: Record<string, unknown> | undefined;
    await page.route("**/api/v1/**", route => {
      const req = route.request();
      if (req.method() === "POST") {
        decision = req.postDataJSON();
        return route.fulfill({ json: { redirect_to: "/mcp/authorize" } });
      }
      if (req.url().includes("/consent/")) return route.fulfill({ json: {
        account_id: "employee", account_email: "employee@example.invalid", client_name: "BB",
        callback_host: "example.invalid", access_days: 30,
        organizations: [{ id: "org", name: "Office", is_current: true, scopes: [
          "sites:catalog", "sites:edit", "sites:publish", "sites:leads", "sites:status", "sites:chats",
          "clients:read", "clients:write", "board:read", "board:write",
        ] }],
      } });
      return route.fulfill({ json: { id: "employee", org_id: "org" } });
    });
    await page.goto("/mcp/authorize?request=test");
    const lifetime = page.getByLabel("Срок доступа");
    await expect(lifetime).toHaveValue("limited");
    await expect(page.getByLabel("Публиковать весь каталог на сайте")).not.toBeChecked();
    const allow = page.getByRole("button", { name: "Подключить" });
    await expect(allow).toBeInViewport({ ratio: 1 });
    await lifetime.selectOption("until_revoked");
    const scroller = page.locator(".auth-shell__stage");
    await scroller.hover();
    await page.mouse.wheel(0, 1800);
    const last = page.getByLabel("Создавать и изменять задачи");
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.check();
    await expect(allow).toBeInViewport({ ratio: 1 });
    await allow.click();
    await expect.poll(() => decision).toMatchObject({
      organization_id: "org", action: "allow", until_revoked: true, scopes: ["board:read", "board:write"],
    });
  });
}
