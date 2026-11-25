import { expect, test } from "@playwright/test";

test("creates a group from selected colleagues and displays its conversation", async ({ page }) => {
  const me = { id: "maria", name: "Мария", org_id: "wcb", role: "manager", modules: [] };
  const people = ["Анна", "Иван"].map((name, i) => ({
    user_id: "user-" + i, name, unread: 0, conversation_id: null, last_message: null,
  }));
  const rooms = [{
    id: "launch", kind: "group", title: "Запуск сайта",
    unread: 0, last_message: null, member_count: 3, can_manage: true,
  }];
  let selectedMembers: string[] = [];
  let sentText = "";
  let removed = false;
  let roomsUnavailable = false;
  let releaseSend!: () => void;
  const delayedSend = new Promise<void>((resolve) => { releaseSend = resolve; });
  await page.context().addCookies([{ name: "wcb_access", value: "fixture", url: "http://127.0.0.1:3219/" }]);
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith("/auth/me")) return route.fulfill({ json: me });
    if (path.endsWith("/workspaces/current")) return route.fulfill({ json: { active_role: null, roles: [] } });
    if (path.endsWith("/contacts")) return route.fulfill({ json: people });
    if (path.endsWith("/messages/rooms")) {
      return roomsUnavailable ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: rooms });
    }
    if (path.endsWith("/messages/dm/user-0")) return route.fulfill({ json: { messages: [], conversation_id: null } });
    if (path.endsWith("/rooms/launch")) return route.fulfill({ json: { conversation_id: "launch", messages: [{
      id: "m1", author_id: "user-0", author_name: "Анна", mine: false,
      kind: "text", body: "Тексты согласованы.", created_at: "2026-11-25T02:15:00Z",
    }] } });
    if (path.endsWith("/messages/groups") && method === "POST") {
      const payload = route.request().postDataJSON();
      selectedMembers = payload.user_ids;
      const group = { ...rooms[0], id: "new", title: payload.title, member_count: 2 };
      rooms.unshift(group);
      return route.fulfill({ status: 201, json: group });
    }
    if (path.endsWith("/rooms/new/members")) return route.fulfill({ json: [
      { user_id: me.id, name: me.name, is_owner: true },
      { user_id: people[1].user_id, name: people[1].name, is_owner: false },
    ] });
    if (path.endsWith("/rooms/new") && method === "POST") {
      const body: string = route.request().postDataJSON().body;
      sentText = body;
      if (body === "Проверка переключения") await delayedSend;
      return route.fulfill({ status: 201, json: {
        id: body === "Всем привет" ? "sent" : "sent-late", author_id: me.id, author_name: me.name, mine: true,
        kind: "text", body, created_at: "2026-11-25T02:30:00Z",
      } });
    }
    if (path.endsWith("/rooms/new")) {
      return removed
        ? route.fulfill({ status: 404, json: { detail: "Чат недоступен" } })
        : route.fulfill({ json: { conversation_id: "new", messages: [] } });
    }
    if (path.endsWith("/read") || path.endsWith("/unread-count")) return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: {} });
  });

  await page.goto("/messages");
  await page.getByRole("button", { name: "Группы", exact: true }).click();
  await expect(page.getByText("Тексты согласованы.")).toBeVisible();
  await expect(page.getByLabel("Чат «Запуск сайта»").getByText("Анна", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Создать группу" }).click();
  const dialog = page.getByRole("dialog", { name: "Новая группа" });
  await dialog.getByLabel("Название").fill("Подготовка релиза");
  await dialog.getByRole("checkbox", { name: "Иван" }).check();
  await dialog.getByRole("button", { name: "Создать группу" }).click();
  const chat = page.getByLabel("Чат «Подготовка релиза»");
  await chat.getByRole("button", { name: "2 участника" }).click();
  expect(selectedMembers).toEqual(["user-1"]);
  const roster = page.getByRole("dialog", { name: "Участники" });
  await expect(roster.getByText("Иван")).toBeVisible();
  await expect(roster.getByText("Создатель")).toBeVisible();
  await roster.getByRole("button", { name: "Закрыть" }).click();
  await chat.getByPlaceholder("Сообщение…").fill("Всем привет");
  await chat.getByRole("button", { name: "Отправить" }).click();
  await expect(chat.getByText("Всем привет")).toBeVisible();
  expect(sentText).toBe("Всем привет");

  await chat.getByPlaceholder("Сообщение…").fill("Проверка переключения");
  await chat.getByRole("button", { name: "Отправить" }).click();
  await expect.poll(() => sentText).toBe("Проверка переключения");
  await page.getByRole("button", { name: "Запуск сайта", exact: true }).click();
  const response = page.waitForResponse((res) => res.url().endsWith("/rooms/new") && res.request().method() === "POST");
  releaseSend();
  await response;
  const launch = page.getByLabel("Чат «Запуск сайта»");
  await expect(launch.getByText("Тексты согласованы.")).toBeVisible();
  await expect(launch.getByText("Проверка переключения")).toHaveCount(0);

  await page.goto("/messages?room=new");
  await expect(chat.getByRole("button", { name: "2 участника" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 780 });
  await expect(chat.getByPlaceholder("Сообщение…")).toBeInViewport();
  removed = true;
  rooms.splice(0);
  await expect(page.getByText("Чат недоступен")).toBeVisible();
  await expect(page.getByText("Всем привет")).toHaveCount(0);
  await page.getByRole("button", { name: "Группы", exact: true }).click();
  await expect(page.getByText("У вас пока нет групповых чатов")).toBeVisible();

  roomsUnavailable = true;
  await page.goto("/messages");
  await page.getByRole("button", { name: "Группы", exact: true }).click();
  await expect(page.getByText("Не удалось загрузить группы и отделы")).toBeVisible();
});

test("assigns employees to a department from People", async ({ page }) => {
  const me = { id: "maria", name: "Мария", email: "maria@test.invalid", org_id: "wcb", role: "admin", modules: [] };
  const dept = { id: "engineering", title: "Инженерный отдел", user_ids: [] as string[] };
  await page.context().addCookies([{ name: "wcb_access", value: "fixture", url: "http://127.0.0.1:3219/" }]);
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith("/auth/me")) return route.fulfill({ json: me });
    if (path.endsWith("/workspaces/current")) return route.fulfill({ json: { active_role: null, roles: [] } });
    if (path.endsWith("/workspaces/configuration")) return route.fulfill({ json: { configuration: { roles: [], assignments: {} } } });
    if (path.endsWith("/users")) return route.fulfill({ json: [me] });
    if (path.endsWith("/users/assignable-modules")) return route.fulfill({ json: { modules: [] } });
    if (path.endsWith("/contacts")) return route.fulfill({ json: [{ user_id: "ivan", name: "Иван" }] });
    if (path.endsWith("/departments") && method === "POST") {
      dept.title = route.request().postDataJSON().title;
      return route.fulfill({ status: 201, json: dept });
    }
    if (path.endsWith("/departments")) return route.fulfill({ json: [] });
    if (path.endsWith("/departments/engineering/members") && method === "PUT") {
      dept.user_ids = route.request().postDataJSON().user_ids;
      return route.fulfill({ json: dept });
    }
    if (path.endsWith("/unread-count")) return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: {} });
  });

  await page.goto("/users");
  await page.getByText("Отделы", { exact: true }).click();
  await page.getByLabel("Новый отдел").fill("Инженерный отдел");
  await page.getByRole("button", { name: "Создать отдел" }).click();
  await page.getByRole("checkbox", { name: "Иван" }).check();
  await page.getByRole("button", { name: "Сохранить состав" }).click();
  await expect(page.getByText("Состав сохранён.")).toBeVisible();
  expect(dept.user_ids).toEqual(["ivan"]);
});
