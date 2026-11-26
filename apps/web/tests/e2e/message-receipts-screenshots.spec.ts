import { expect, Page, test } from "@playwright/test";

const path = "/api/v1/messages";
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function session(page: Page) {
  await page.context().addCookies([{ name: "wcb_access", value: "fixture", url: "http://127.0.0.1:3219/" }]);
  await page.route("**/api/v1/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (endpoint.endsWith("/auth/me")) json = { id: "me", name: "Мария", org_id: "wcb", role: "manager", modules: [] };
    if (endpoint.endsWith("/workspaces/current")) json = { active_role: null, roles: [] };
    if (endpoint.endsWith("/contacts")) json = [{ user_id: "anna", name: "Анна", unread: 0, last_message: null }];
    if (endpoint.endsWith("/rooms")) json = [{ id: "launch", kind: "group", title: "Запуск", unread: 0, member_count: 2, can_manage: false }];
    if (endpoint.endsWith("/unread-count") || endpoint.endsWith("/read")) json = { count: 0 };
    await route.fulfill({ json });
  });
}

function message(id: string, body: string, created_at: string, mine = false) {
  return { id, body, created_at, mine, kind: "text", author_id: mine ? "me" : "anna", author_name: mine ? "Мария" : "Анна" };
}

async function pasteScreenshot(page: Page) {
  await page.getByPlaceholder("Сообщение…").evaluate((input, base64) => {
    const clipboardData = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (value) => value.charCodeAt(0));
    clipboardData.items.add(new File([bytes], "image.png", { type: "image/png" }));
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, png);
}

test("updates a personal receipt even when the poll contains no new messages", async ({ page }) => {
  await session(page);
  const earlier = message("first", "Первое сообщение", "2026-11-26T04:00:00.000001Z", true);
  const later = message("second", "Следующее сообщение", "2026-11-26T04:00:00.000002Z", true);
  let peerLastReadAt: string | null = null;
  await page.route("**" + path + "/dm/anna**", async (route) => {
    const url = new URL(route.request().url());
    await route.fulfill({ json: { conversation_id: "direct", peer_last_read_at: peerLastReadAt,
      messages: url.searchParams.has("after") ? [] : [earlier, later] } });
  });

  await page.goto("/messages?peer=anna");
  await expect(page.getByRole("img", { name: "Отправлено" })).toHaveCount(2);
  peerLastReadAt = earlier.created_at;
  await expect(page.getByRole("img", { name: "Прочитано" })).toHaveCount(1, { timeout: 10_000 });
  await expect(page.getByRole("img", { name: "Отправлено" })).toHaveCount(1);

  for (const theme of ["dark", "light"]) {
    await page.locator("html").evaluate((html, theme) => { html.dataset.theme = theme; }, theme);
    const labels = await page.locator(".chat-msg--mine .chat-msg__time, .chat-msg__receipt").evaluateAll((elements) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      function luminance(color: string) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [red, green, blue] = Array.from(ctx.getImageData(0, 0, 1, 1).data).map((value) => {
          const channel = value / 255;
          return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      }
      return elements.map((element) => {
        const foreground = luminance(getComputedStyle(element).color);
        const background = luminance(getComputedStyle(element.closest(".chat-msg__bubble")!).backgroundColor);
        return {
          label: element.getAttribute("aria-label") ?? "Время",
          contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
        };
      });
    });
    for (const { label, contrast } of labels) {
      expect(contrast, theme + " / " + label).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("only acknowledges new messages in the visible, focused conversation", async ({ page }) => {
  await session(page);
  const history = Array.from({ length: 25 }, (_, i) => message(
    "history-" + i, "История сообщения " + i, new Date(Date.UTC(2026, 10, 26, 4, 0, i)).toISOString(),
  ));
  const next = message("new", "Новое сообщение при прокрутке", "2026-11-26T04:01:00Z");
  const read: string[] = [];
  let hasNew = false;
  await page.route("**" + path + "/dm/anna**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/read")) {
      read.push(url.searchParams.get("through") ?? "");
      return route.fulfill({ json: { count: 0 } });
    }
    const after = url.searchParams.get("after");
    const messages = !after ? history : hasNew && after !== next.created_at ? [next] : [];
    return route.fulfill({ json: { messages, conversation_id: "direct", peer_last_read_at: null } });
  });

  await page.goto("/messages?peer=anna");
  await expect.poll(() => read).toContain(history.at(-1)!.id);
  const list = page.locator(".chat__list");
  await list.evaluate((element) => { element.scrollTop = 0; });
  await expect(page.getByText(history[0].body, { exact: true })).toBeInViewport();
  hasNew = true;
  const unread = page.getByText(next.body);
  await expect(unread).toBeAttached({ timeout: 10_000 });
  await expect(unread).not.toBeInViewport();
  expect(read).not.toContain(next.id);
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, value: true }));
  await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(unread).toBeInViewport();
  expect(read).not.toContain(next.id);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => read).toContain(next.id);
});

test("keeps a pasted screenshot and caption for retry and displays the sent image", async ({ page }) => {
  await session(page);
  const endpoint = path + "/rooms/launch";
  let uploads = 0;
  await page.route("**" + endpoint, (route) => route.fulfill({ json: { conversation_id: "launch", messages: [] } }));
  await page.route("**" + endpoint + "/files", async (route) => {
    const multipart = route.request().postData() ?? "";
    expect(multipart).toContain("Скриншот.png");
    expect(multipart).toContain("Важная подпись");
    expect(multipart).toContain("screenshot");
    if (++uploads === 1) return route.fulfill({ status: 503, json: { detail: "Попробуйте ещё раз" } });
    return route.fulfill({ status: 201, json: {
      ...message("image", "Важная подпись", "2026-11-26T04:01:00Z", true), kind: "file",
      file: { id: "fixture-png", name: "Скриншот.png", mime_type: "image/png", size: 68 },
    } });
  });
  await page.route("**" + path + "/files/fixture-png/content", (route) => route.fulfill({
    contentType: "image/png", body: Buffer.from(png, "base64"),
  }));

  await page.goto("/messages?room=launch");
  await expect(page.getByText("Сообщений пока нет. Напишите первым.")).toBeVisible();
  await pasteScreenshot(page);
  const preview = page.getByRole("img", { name: "Предпросмотр скриншота" });
  await expect(preview).toBeVisible();
  await expect(page.getByRole("button", { name: "Отправить" })).toBeEnabled();
  expect(uploads).toBe(0);
  await page.getByRole("button", { name: "Убрать скриншот" }).click();
  await expect(preview).toHaveCount(0);
  await pasteScreenshot(page);
  const input = page.getByPlaceholder("Сообщение…");
  await input.fill("Важная подпись");
  await input.press("Enter");
  await expect(page.getByText("Попробуйте ещё раз")).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(input).toHaveValue("Важная подпись");
  await page.getByRole("button", { name: "Отправить" }).click();
  await expect(page.getByRole("img", { name: "Скриншот.png" })).toBeVisible();
  await expect(page.getByText("Важная подпись")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(input).toHaveValue("");
});
