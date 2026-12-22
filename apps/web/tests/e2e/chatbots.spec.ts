import { expect, test } from "@playwright/test";

test("chatbot settings, knowledge and history share the active site", async ({
  page,
  baseURL,
}) => {
  await page
    .context()
    .addCookies([
      { name: "wcb_access", value: "playwright-fixture", url: baseURL! },
    ]);
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const routes: Record<string, unknown> = {
      "/api/v1/auth/me": {
        id: "1",
        first_name: "Тест",
        org_id: "test",
        role: "admin",
        modules: ["sites"],
      },
      "/api/v1/workspaces/current": {
        active_role: null,
        roles: [],
        visible_modules: ["sites"],
      },
      "/api/v1/chatbots": [
        { key: "evobox", name: "EvoBox", origin: "https://evoboxvl.ru" },
      ],
      "/api/v1/chatbots/evobox": {
        name: "Эва",
        welcome: "Здравствуйте",
        version: 2,
        history_enabled: true,
      },
      "/api/v1/chatbots/evobox/policy": {
        mode: "faq",
        version: 1,
        entries: [],
        products: {},
        fallback: "Уточните вопрос",
      },
      "/api/v1/chatbots/evobox/conversations": {
        more: false,
        items: [
          {
            id: "example",
            latest: "2026-01-01",
            turns: [
              {
                message: "Касса",
                answer: "Подберём кассу",
                time: "2026-01-01",
              },
            ],
            requests: [{ id: "abc", status: "new" }],
          },
        ],
      },
    };
    return route.fulfill({ json: routes[path] ?? {} });
  });
  await page.goto("/chatbots?site=evobox&view=history");
  await expect(page.getByText("Подберём кассу")).toBeVisible();
  await expect(
    page.locator("main h1").filter({ hasText: "Чат-боты" }),
  ).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Сайт" })).toHaveValue(
    "evobox",
  );
  await page
    .getByRole("button", { name: "Настройки", exact: true })
    .last()
    .click();
  const greeting = page.getByLabel(/Приветствие/);
  await greeting.fill("Добрый день!");
  await expect(
    page.locator("aside p").filter({ hasText: "Добрый день!" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "База знаний и ответы" }).click();
  await expect(page.getByLabel("Как отвечать")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Диалоги", exact: true }).click();
  await expect(page.getByText("Подберём кассу")).toBeVisible();
  await expect(page.locator('a[href="/requests?inquiry=abc"]')).toBeVisible();
  await page
    .getByRole("button", { name: /^Настройки/ })
    .last()
    .click();
  await expect(greeting).toHaveValue("Добрый день!");
  await expect(page.locator("body")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
