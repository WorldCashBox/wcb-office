import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { BoardData, CardData } from "../../src/lib/tasks/types";

const person = { id: "fixture-user", email: "test@example.invalid", name: "Анна", avatarColor: "#64748b" };
const firstTitle = "Проверить подключение кассы";
const otherTitle = "Обновить памятку для клиентов";
const longDescription = Array.from({ length: 70 }, (_, n) => `Строка описания ${n + 1}`).join("\n");

function task(overrides: Partial<CardData>): CardData {
  return {
    id: "primary", title: firstTitle, columnId: "new", priority: 3, projectId: "pilot",
    projectIds: ["pilot"], kind: "task", description: null, dueDate: null, estimateMin: null,
    startTime: null, endTime: null, startsAt: null, endsAt: null, meetingStatus: null,
    workBlock: null,
    order: 0, tags: [], customFieldValues: {}, assignees: [person], attachments: [],
    subtasks: [{ id: "step-1", title: "Сверить серийный номер", done: false, order: 0, completedAt: null, completedById: null, completedByName: null }],
    ...overrides,
  };
}

async function stubServices(page: Page, options: { failFirstSave?: boolean; noModule?: boolean; scheduledTasks?: boolean; allDepartments?: boolean; rejectFirstCreate?: boolean; taskDescription?: string } = {}) {
  await page.context().addCookies([{ name: "wcb_access", value: "playwright-fixture", url: "http://127.0.0.1:3219/" }]);
  const board: BoardData = {
    id: "engineering", title: "Инженеры", users: [person],
    tags: [{ id: "test-tag", boardId: "engineering", name: "Проверка", color: "#506680", order: 0, archived: false }],
    customFields: [{ id: "test-field", boardId: "engineering", name: "Площадка", type: "text", options: [], order: 0, archived: false }],
    projects: [{ id: "pilot", boardId: "engineering", title: "Пилот касс", description: "Подключение первой точки", url: null, color: "#506680", order: 0, status: "active", taskCount: 1 }],
    columns: [
      { id: "new", boardId: "engineering", title: "Новое", order: 0, color: null, cards: [task({ description: options.taskDescription ?? null })] },
      { id: "doing", boardId: "engineering", title: "В процессе", order: 1, color: null, cards: [task({ id: "other", title: otherTitle, columnId: "doing", projectId: null, projectIds: [], assignees: [], subtasks: [] })] },
    ],
  };
  if (options.scheduledTasks) {
    board.columns[0]!.cards[0]!.dueDate = "2026-11-18";
    board.columns[1]!.cards[0]!.dueDate = "2026-11-19";
    board.columns[1]!.cards.push(task({ id: "late", title: "Просроченная проверка", columnId: "doing", dueDate: "2026-11-17" }));
    board.columns.push({
      id: "done", boardId: board.id, title: "Готово", order: 2, color: null,
      cards: [task({ id: "closed", title: "Закрытая задача", columnId: "done", dueDate: "2026-11-18" })],
    });
  }
  if (options.allDepartments) {
    board.columns.forEach(column => { column.title = `Инженеры · ${column.title}`; });
  }
  const posted: Array<{ title: string; projectIds: string[]; columnId: string }> = [];
  const patches: Array<Partial<CardData>> = [];
  let activityAvailable = false;
  const chatMessages: Array<{id: string; author_id: string; author_name: string; mine: boolean; kind: string; body: string; file: null; entity_url: null; entity_id: null; created_at: string}> = [];

  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/me") {
      return route.fulfill({ json: { ...person, first_name: person.name, org_id: "test", role: "user", modules: options.noModule ? [] : ["board"] } });
    }
    if (path === "/api/v1/users/directory") return route.fulfill({ json: [person] });
    if (path === "/api/v1/workspaces/current") return route.fulfill({ json: { active_role: null, roles: [], visible_modules: ["board"] } });
    if (path === "/api/v1/engineering/state") return route.fulfill({ json: {
      canManage: false, mySkills: [], fns: { ok: false, detail: "" }, jobs: [], prompts: [], stats: [], checklists: [],
    } });
    if (path === "/api/v1/clients") return route.fulfill({ json: { items: [] } });
    if (path === "/api/v1/task-schedules") return route.fulfill({ json: { items: [], total: 0 } });
    if (path === "/api/v1/task-schedules/calendar/month") return route.fulfill({ json: { items: [] } });
    if (path === "/api/v1/messages/task-room/primary") return route.fulfill({ json: { id: "fixture-room" } });
    if (path === "/api/v1/messages/rooms/fixture-room/members") return route.fulfill({ json: [{ user_id: person.id, name: person.name, is_owner: true }] });
    if (path === "/api/v1/messages/rooms/fixture-room/read") return route.fulfill({ json: { count: 0 } });
    if (path === "/api/v1/messages/rooms/fixture-room") {
      if (route.request().method() === "POST") {
        const message = { id: `chat-${chatMessages.length}`, author_id: person.id, author_name: person.name,
          mine: true, kind: "text", body: route.request().postDataJSON().body as string,
          file: null, entity_url: null, entity_id: null, created_at: new Date().toISOString() };
        chatMessages.push(message);
        return route.fulfill({ status: 201, json: message });
      }
      return route.fulfill({ json: { conversation_id: "fixture-room", messages: chatMessages } });
    }
    if (path.endsWith("unread-count")) return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: {} });
  });

  await page.route("**/api/tasks/**", (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/tasks/", "");
    const method = route.request().method();
    if (path === "boards/current") return route.fulfill({ json: board });
    if (path === "boards/departments") {
      return route.fulfill({ json: {
        canSwitch: false, canSeeDigest: false, current: options.allDepartments ? "all" : "development",
        departments: [], submitTo: [],
      } });
    }
    if (path === "users/sync") return route.fulfill({ json: { users: [person] } });
    if (path === "activity" && new URL(route.request().url()).searchParams.get("cardId") === "primary") {
      if (!activityAvailable) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({
        json: [{
          id: "event-1", cardId: "primary", boardId: board.id, actorId: person.id,
          actorName: person.name, message: "Анна обновила срок", action: "card_updated",
          meta: null, createdAt: 1795000000,
        }],
      });
    }
    if (path.endsWith("/comments")) {
      if (method !== "POST") return route.fulfill({ json: [] });
      return route.fulfill({
        status: 201,
        json: {
          id: "comment-1", cardId: "primary", authorId: person.id, authorName: person.name,
          body: route.request().postDataJSON().body, createdAt: 1795000000,
        },
      });
    }
    if (path === "cards/reorder") return route.fulfill({ json: { ok: true } });
    if (path === "cards" && method === "POST") {
      const input = route.request().postDataJSON() as (typeof posted)[number];
      posted.push(input);
      if (options.rejectFirstCreate && posted.length === 1) {
        return route.fulfill({ status: 400, json: { error: { fieldErrors: { description: ["Invalid"] } } } });
      }
      const created = task({
        id: `created-${posted.length}`, title: input.title, columnId: input.columnId,
        projectId: input.projectIds[0] ?? null, projectIds: input.projectIds, assignees: [], subtasks: [],
      });
      board.columns.find((column) => column.id === input.columnId)!.cards.push(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (/^cards\/[^/]+$/.test(path) && method === "PATCH") {
      const patch = route.request().postDataJSON() as Partial<CardData>;
      patches.push(patch);
      if (options.failFirstSave && patches.length === 1) return route.fulfill({ status: 503, json: { error: "Service unavailable" } });
      const saved = Object.assign(board.columns[0]!.cards[0]!, patch);
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ status: 404, json: { error: "Unknown fixture route" } });
  });
  return { posted, patches, allowActivity: () => { activityAvailable = true; } };
}

function toggleFilters(page: Page) {
  return page.getByRole("button", { name: /^Фильтры/ }).click();
}

test("header sections and task layouts navigate independently", async ({ page }) => {
  await stubServices(page);
  await page.route("**/api/tasks/boards/departments", route => route.fulfill({
    json: { canSwitch: false, canSeeDigest: true, current: "engineering", departments: [], submitTo: [] },
  }));
  await page.goto("/tasks?view=table&projectFilter=pilot");
  const header = page.getByRole("banner");
  const nav = header.getByRole("navigation", { name: "Разделы задач" });
  const layouts = page.getByRole("tablist", { name: "Вид задач" });
  await expect(nav.getByRole("button", { name: "Задачи", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(header.getByRole("heading", { name: "Задачи" })).toHaveCount(0);
  await expect(header.getByRole("tablist")).toHaveCount(0);
  await layouts.getByRole("tab", { name: "Таблица" }).press("ArrowRight");
  await expect(layouts.getByRole("tab", { name: "Доска" })).toBeFocused();
  for (const name of ["План", "Повторяющиеся", "Аналитика", "Итог"]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(nav.getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(layouts).toHaveCount(0);
    const button = nav.getByRole("button", { name, exact: true });
    await expect.poll(() => button.evaluate(el => {
      const pill = el.parentElement!.querySelector("span")!.getBoundingClientRect();
      const tab = el.getBoundingClientRect();
      return Math.max(Math.abs(pill.left - tab.left), Math.abs(pill.right - tab.right));
    })).toBeLessThan(1.1);
  }
  await nav.getByRole("button", { name: "Задачи", exact: true }).click();
  await expect(layouts.getByRole("tab", { name: "Доска" })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/projectFilter=pilot/);
});

test("closing task details preserves search and the selected project across views", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { allowActivity } = await stubServices(page, { taskDescription: longDescription });
  await page.goto("/tasks");
  await toggleFilters(page);
  await page.getByRole("button", { name: "Проект", exact: true }).click();
  await page.getByRole("combobox", { name: "Найти проект" }).fill("касс");
  await page.getByRole("option", { name: "Пилот касс", exact: true }).click();
  const list = page.getByRole("tabpanel", { name: "Таблица" });
  await expect(page.getByRole("heading", { name: "Пилот касс" })).toBeVisible();
  await expect(page.getByText("Подключение первой точки")).toBeVisible();
  await expect(list.getByText(otherTitle)).toHaveCount(0);

  const search = page.getByRole("textbox", { name: "Поиск по задачам" });
  await search.fill("Серийный номер");
  const taskButton = list.getByRole("button", { name: new RegExp(firstTitle) });
  await expect(taskButton).toBeVisible();
  await taskButton.press("Enter");
  const details = page.getByRole("dialog", { name: "Детали задачи" });
  await expect(details.getByRole("textbox", { name: "Название задачи" })).toHaveValue(firstTitle);
  await expect(details).toBeFocused();
  const rightGap = await details.evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    const backdrop = panel.parentElement!.getBoundingClientRect();
    return Math.abs(bounds.right - backdrop.right);
  });
  expect(rightGap).toBeLessThan(2);
  const description = details.getByRole("tabpanel", { name: "Описание" });
  await expect(description).toContainText("Строка описания 70");
  await expect.poll(() => description.evaluate((pane) => pane.scrollHeight - pane.clientHeight)).toBeGreaterThan(100);
  await description.getByRole("button", { name: "Изменить" }).click();
  await expect(description.getByRole("textbox", { name: "Описание" })).toBeFocused();
  await description.getByRole("textbox", { name: "Описание" }).fill(longDescription + "\nПроверить итог");
  await description.getByRole("button", { name: "Готово" }).click();
  await expect(description).toContainText("Проверить итог");
  const descriptionTab = details.getByRole("tab", { name: "Описание" });
  await descriptionTab.press("ArrowRight");
  const properties = details.getByRole("tabpanel", { name: "Свойства" });
  await expect(properties.getByRole("button", { name: "Стадия" })).toBeVisible();
  await expect(properties.getByText("Проекты")).toBeVisible();
  await details.getByRole("tab", { name: /^Чек-лист/ }).click();
  await expect(details.getByLabel("Новый пункт чек-листа")).toBeInViewport();
  await details.getByRole("tab", { name: "Сообщения" }).click();
  const comment = details.getByRole("textbox", { name: "Сообщение", exact: true });
  await expect(comment).toBeInViewport();
  await comment.fill("Проверка комментария");
  await details.getByRole("tab", { name: "Лента" }).click();
  await expect(details.getByRole("alert")).toHaveText("Не удалось загрузить ленту");
  allowActivity();
  await details.getByRole("button", { name: "Повторить" }).click();
  await expect(details.getByText("Анна обновила срок")).toBeVisible();
  await details.getByRole("tab", { name: "Сообщения" }).click();
  await expect(comment).toHaveValue("Проверка комментария");
  await details.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect(details.getByText("Проверка комментария", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await page.getByRole("tab", { name: "Доска" }).click();
  await expect(search).toHaveValue("Серийный номер");
  const table = page.getByRole("tabpanel", { name: "Доска" });
  await expect(table.getByText(firstTitle)).toBeVisible();
  await expect(table.getByText(otherTitle)).toHaveCount(0);

  await page.goBack();
  await expect(taskButton).toBeVisible();
  await expect(page).not.toHaveURL(/card=/);
});

test("failed save keeps the edit, retries and survives reloading the direct link", async ({ page }) => {
  const { patches } = await stubServices(page, { failFirstSave: true });
  await page.goto("/tasks?view=list&card=primary");
  const panel = page.getByRole("dialog", { name: "Детали задачи" });
  const title = panel.getByRole("textbox", { name: "Название задачи" });
  await expect(title).toHaveValue(firstTitle);
  await title.fill("Проверить подключение терминала");
  await title.press("Enter");
  await expect(panel.getByText("Изменения не сохранились.")).toBeVisible();
  await expect(title).toHaveValue("Проверить подключение терминала");
  await panel.getByRole("button", { name: "Повторить" }).click();
  await expect(panel.getByText("Сохранено", { exact: true })).toBeVisible();
  expect(patches).toEqual([{ title: "Проверить подключение терминала" }, { title: "Проверить подключение терминала" }]);
  await page.reload();
  await expect(title).toHaveValue("Проверить подключение терминала");
});

test("project search combines with scope and keeps management separate", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=table&scope=mine");
  await toggleFilters(page);
  const picker = page.getByRole("button", { name: "Проект", exact: true });
  await picker.click();
  const search = page.getByRole("combobox", { name: "Найти проект" });
  await search.fill("xyz");
  await expect(page.getByText("Ничего не найдено")).toBeVisible();
  await search.press("Escape");
  await expect(picker).toBeFocused();
  await picker.click();
  await search.fill("КАСС");
  await page.getByRole("option", { name: "Пилот касс", exact: true }).click();
  await expect(page).toHaveURL(/projectFilter=pilot/);
  await expect(page.getByLabel("Выборка задач")).toHaveText("Мои задачи");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await toggleFilters(page);
  await page.getByRole("button", { name: "Сбросить всё" }).click();
  await toggleFilters(page);
  await expect(page.getByLabel("Выборка задач")).toHaveText("Все задачи");
  await expect(picker).toBeVisible();
  await page.getByRole("button", { name: "Управление проектами" }).click();
  await expect(page.getByRole("dialog")).toContainText("Новый проект");
});

test("legacy list preferences open the table and preserve project filters", async ({ page }) => {
  await stubServices(page);
  await page.addInitScript(() => localStorage.setItem("office.tasks.layout", "list"));
  await page.goto("/tasks");
  await toggleFilters(page);
  await page.getByRole("button", { name: "Проект", exact: true }).click();
  await page.getByRole("combobox", { name: "Найти проект" }).fill("касс");
  await page.getByRole("option", { name: "Пилот касс", exact: true }).click();
  await expect(page).toHaveURL(/view=table/);
  await expect(page.getByRole("tab", { name: "Список" })).toHaveCount(0);
  await page.goto("/tasks?view=list&projectFilter=pilot");
  const panel = page.getByRole("tabpanel", { name: "Таблица" });
  await expect(panel.getByText(firstTitle)).toBeVisible();
  await expect(panel.getByText(otherTitle)).toHaveCount(0);
});

test("phone opens details as a dialog and keyboard returns to the selected row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubServices(page);
  await page.goto("/tasks?view=list");
  const scope = page.getByRole("button", { name: "Выборка задач" });
  await toggleFilters(page);
  await scope.click();
  await page.getByRole("option", { name: "Мои задачи", exact: true }).click();
  await toggleFilters(page);
  const row = page.getByRole("tabpanel", { name: "Таблица" }).getByRole("button", { name: new RegExp(firstTitle) });
  await row.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Детали задачи" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const sheet = await dialog.evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    const backdrop = panel.parentElement!.getBoundingClientRect();
    return {
      widthGap: Math.abs(bounds.width - backdrop.width),
      topGap: bounds.top - backdrop.top,
      bottomGap: Math.abs(bounds.bottom - backdrop.bottom),
    };
  });
  expect(sheet.widthGap).toBeLessThan(2);
  expect(Math.abs(sheet.topGap)).toBeLessThan(2);
  expect(sheet.bottomGap).toBeLessThan(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("missing direct link and restricted modules do not expose data", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=analytics&card=missing");
  await expect(page.getByText("Задача по этой ссылке недоступна в выбранном отделе.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Разделы задач" }).getByRole("button", { name: "Аналитика" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Разделы задач" }).getByRole("button", { name: "Итог" })).toHaveCount(0);
  await page.getByRole("button", { name: "Закрыть сообщение" }).click();
  await expect(page).not.toHaveURL(/card=/);
});

test("user without Tasks access does not load the board", async ({ page }) => {
  await stubServices(page, { noModule: true });
  let boardRequests = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/tasks/boards/current")) boardRequests++;
  });
  await page.goto("/tasks");
  await expect(page.getByText("Модуль задач не подключён для этой организации.")).toBeVisible();
  await expect(page.getByRole("tablist", { name: "Вид задач" })).toHaveCount(0);
  expect(boardRequests).toBe(0);
});

test("today and upcoming use due dates; completed and overdue tasks keep their meaning", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 18, 12));
  await stubServices(page, { scheduledTasks: true });
  await page.goto("/tasks?view=list");
  const scope = page.getByRole("button", { name: "Выборка задач" });
  const list = page.getByRole("tabpanel", { name: "Таблица" });
  await expect(list.getByText("Просроченная проверка", { exact: true })).toBeVisible();
  await toggleFilters(page);
  await scope.click();
  await page.getByRole("option", { name: "Сегодня", exact: true }).click();
  await toggleFilters(page);
  await expect(list.getByText(firstTitle)).toBeVisible();
  await expect(list.getByText(otherTitle)).toHaveCount(0);
  await expect(list.getByText("Закрытая задача")).toHaveCount(0);
  await expect(list.getByText("Просроченная проверка")).toHaveCount(0);
  await toggleFilters(page);
  await scope.click();
  await page.getByRole("option", { name: "Предстоящие", exact: true }).click();
  await toggleFilters(page);
  await expect(list.getByText(otherTitle)).toBeVisible();
  await expect(list.getByText(firstTitle)).toHaveCount(0);
});

test("moving planned work changes the calendar without changing the task deadline", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 18, 12));
  const { patches } = await stubServices(page, { scheduledTasks: true });
  await page.goto("/tasks?view=calendar&card=primary");
  const details = page.getByRole("dialog", { name: "Детали задачи" });
  const editor = details.getByRole("form", { name: "Рабочий блок" });
  const close = details.getByRole("button", { name: "Закрыть", exact: true });
  const properties = details.getByRole("tab", { name: "Свойства" });
  await properties.click();
  await expect(editor).toBeHidden();
  await page.getByRole("button", { name: "Запланировать время", exact: true }).click();
  await editor.getByLabel("Начало").fill("2026-11-19T10:00");
  await editor.getByLabel("Конец").fill("2026-11-19T11:00");
  await editor.getByRole("button", { name: "Сохранить время" }).click();
  await expect(details.getByText("Сохранено", { exact: true })).toBeVisible();
  await close.click();
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  const week = page.getByRole("region", { name: "Расписание на неделю" });
  const workBlock = week.getByRole("button", { name: /10:00–11:00.*Проверить подключение кассы/ });
  await expect(workBlock).toBeVisible();
  await expect(week.getByRole("button", { name: /Срок.*Проверить подключение кассы/ })).toBeVisible();

  await workBlock.click();
  await properties.click();
  await details.getByRole("button", { name: /^Рабочий блок:/ }).click();
  await editor.getByLabel("Начало").fill("2026-11-20T14:00");
  await editor.getByLabel("Конец").fill("2026-11-20T15:30");
  await editor.getByRole("button", { name: "Сохранить время" }).click();
  await expect(details.getByText("Сохранено", { exact: true })).toBeVisible();
  await close.click();
  await expect(week.getByRole("button", { name: /14:00–15:30.*Проверить подключение кассы/ })).toBeVisible();
  await expect(week.getByRole("button", { name: /10:00–11:00.*Проверить подключение кассы/ })).toHaveCount(0);
  expect(patches).toHaveLength(2);
  expect(patches.every((patch) => patch.workBlock && !("dueDate" in patch))).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Неделя", exact: true }).click();
  await expect(week.getByRole("button", { name: /14:00–15:30.*Проверить подключение кассы/ })).toBeVisible();
});

test("task creation validates the complete form before adding a card", async ({ page }) => {
  const { posted, patches } = await stubServices(page, { rejectFirstCreate: true });
  await page.goto("/tasks?view=table");
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Создать задачу" });
  await form.getByLabel("Название").fill("Проверить сохранение");
  await form.getByLabel("Описание").fill("Описание новой задачи");
  await page.locator(".board-modal-backdrop").click({ position: { x: 5, y: 5 } });
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Название")).toHaveValue("Проверить сохранение");
  await expect(form.getByLabel("Описание")).toHaveValue("Описание новой задачи");
  await form.getByLabel("Добавить тег").fill("Проверка");
  await form.getByLabel("Добавить тег").press("Enter");
  await form.getByRole("button", { name: "+ Поле", exact: true }).click();
  await form.getByRole("button", { name: /^Площадка/ }).click();
  await form.getByLabel("Площадка", { exact: true }).fill("Офис");
  await form.getByRole("button", { name: "Создать задачу", exact: true }).click();
  await expect(form.getByText("Проверьте поля задачи: описание")).toBeVisible();
  await expect(form.getByLabel("Описание")).toHaveValue("Описание новой задачи");
  await expect(page.getByRole("tabpanel").getByText("Проверить сохранение")).toHaveCount(0);

  await form.getByRole("button", { name: "Создать задачу", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Название задачи" })).toHaveValue("Проверить сохранение");
  expect(posted).toHaveLength(2);
  expect(posted[1]).toMatchObject({
    title: "Проверить сохранение",
    description: "Описание новой задачи",
    tagIds: ["test-tag"],
    customFieldValues: { "test-field": "Офис" },
  });
  expect(patches).toHaveLength(0);
});

async function stubWorkspaceSwitch(page: Page) {
  await stubServices(page);
  const roles = [
    { key: "leader", title: "Руководитель", view: "board" },
    { key: "engineer", title: "Инженер", view: "table" },
  ];
  let active = roles[0]!;
  await page.route("**/api/v1/workspaces/current", (route) => {
    if (route.request().method() === "PUT") {
      active = roles.find((role) => role.key === route.request().postDataJSON().role)!;
    }
    return route.fulfill({ json: {
      roles, active_role: active.key, visible_modules: ["board"],
      defaults: { home: "/tasks", tasks_view: active.view },
    } });
  });
  await page.route("**/api/tasks/boards/current", (route) => {
    const cards = [task({})];
    if (active.key === "leader") cards.push(task({ id: "development-only", title: otherTitle }));
    return route.fulfill({ json: {
      id: "shared-base", title: "Задачи", users: [person], projects: [],
      columns: [{ id: "new", title: "Новое", order: 0, cards }],
    } });
  });
  await page.goto("/tasks?view=board");
  await expect(page.getByRole("tabpanel").getByText(otherTitle)).toBeVisible();
  return async (name: string) => {
    await page.getByRole("button", { name: "Рабочее место" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  };
}

test("workspace switch removes previous tasks from every view and retries a failed load", async ({ page }) => {
  const select = await stubWorkspaceSwitch(page);
  await page.route("**/api/tasks/boards/current", (route) => route.fulfill({ status: 503, body: "Временно недоступно" }), { times: 1 });
  await select("Инженер");
  await expect(page.getByRole("alert").getByText("Временно недоступно")).toBeVisible();
  await expect(page.getByText(otherTitle)).toHaveCount(0);
  await page.getByRole("button", { name: "Повторить" }).click();
  for (const name of ["Таблица", "Доска"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    const panel = page.getByRole("tabpanel", { name });
    await expect(panel.getByText(firstTitle)).toBeVisible();
    await expect(panel.getByText(otherTitle)).toHaveCount(0);
  }
  await select("Руководитель");
  await expect(page.getByRole("tabpanel").getByText(otherTitle)).toBeVisible();
});

test("a slow board response cannot replace the last selected workspace", async ({ page }) => {
  const select = await stubWorkspaceSwitch(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/tasks/boards/current", async (route) => {
    await pending;
    await route.fulfill({ status: 503, body: "Устаревший ответ" });
  }, { times: 1 });
  const request = page.waitForRequest("**/api/tasks/boards/current");
  await select("Инженер");
  const slowRequest = await request;
  try {
    await expect(page.getByText("Загружаем задачи…")).toBeVisible();
    await expect(page.getByText(otherTitle)).toHaveCount(0);
    await select("Руководитель");
    await expect(page.getByRole("tabpanel").getByText(otherTitle)).toBeVisible();
  } finally {
    release();
  }
  expect(await slowRequest.response()).toBeNull();
  await expect(page.getByText("Устаревший ответ")).toHaveCount(0);
  await expect(page.getByRole("tabpanel").getByText(otherTitle)).toBeVisible();
});

test("risk counts switch lists, survive reloads and exclude closed tasks", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-18T12:00:00"));
  await stubServices(page, { scheduledTasks: true });
  await page.goto("/tasks?view=board");
  const summary = page.getByRole("group", { name: "Требуют внимания" });
  const late = summary.getByRole("button", { name: "1 Просроченные" });
  await expect(late).toBeVisible();
  await expect(summary.getByRole("button", { name: "0 Без срока" })).toBeVisible();
  await late.click();
  await expect(page.locator(".board-card")).toHaveCount(1);
  await expect(page.locator(".board-card")).toContainText("Просрочено");
  await page.reload();
  await expect(late).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: "Таблица" }).click();
  await expect(page.locator(".tv-row")).toHaveCount(1);
  await summary.getByRole("button", { name: "1 Без исполнителя" }).click();
  await expect(page.locator(".tv-row")).toContainText(otherTitle);
  await expect(page.getByRole("tabpanel", { name: "Таблица" })).toContainText(otherTitle);
  await expect(page.getByRole("tabpanel", { name: "Таблица" })).not.toContainText(firstTitle);
});

test("overdue filter excludes completed tasks in the all-departments view", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-19T12:00:00"));
  await stubServices(page, { scheduledTasks: true, allDepartments: true });
  await page.goto("/tasks?view=board");
  const summary = page.getByRole("group", { name: "Требуют внимания" });
  await summary.getByRole("button", { name: "2 Просроченные" }).click();
  await expect(page.locator(".board-card")).toHaveCount(2);
  await expect(page.locator(".board-card").getByText("Закрытая задача")).toHaveCount(0);
});

test("undated mobile tasks can be opened from the calendar in one click", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubServices(page);
  await page.goto("/tasks?view=calendar");
  const summary = page.getByRole("group", { name: "Требуют внимания" });
  await summary.getByRole("button", { name: "2 Без срока" }).click();
  await expect(page.getByRole("tab", { name: "Таблица" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Таблица" })).toContainText(firstTitle);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("calendar creation keeps the selected date and draft across type changes", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=calendar");
  await expect(page.getByRole("tablist").getByRole("tab")).toHaveCount(3);
  await page.locator('.board-cal__cell:not(.is-outside)').filter({ has: page.getByText("13", { exact: true }) }).click();
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  const form = page.getByRole("dialog");
  const title = form.getByLabel("Название", { exact: true });
  await title.fill("Обсудить сроки");
  await form.getByPlaceholder("Зачем задача и что мешает…").fill("Сверить даты");
  await form.getByRole("button", { name: "Встреча", exact: true }).click();
  await expect(form.getByLabel("Дата", { exact: true })).toHaveValue(/-13$/);
  await expect(form.getByPlaceholder("Тема, ссылка на созвон…")).toHaveValue("Сверить даты");
  await expect(title).toHaveValue("Обсудить сроки");
  await form.getByRole("button", { name: "Задача", exact: true }).click();
  await expect(form.getByRole("button", { name: "Создать задачу" })).toBeEnabled();
});

test("column quick entry passes the title into details", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=board");
  await page.getByRole("button", { name: "Добавить задачу в колонку «В процессе»", exact: true }).click();
  await page.getByPlaceholder("Название задачи…").fill("Черновик");
  await page.getByRole("button", { name: "Подробнее", exact: true }).click();
  await expect(page.getByRole("dialog").getByLabel("Название", { exact: true })).toHaveValue("Черновик");
});

test("search and column filters can be cleared independently or together", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=table");
  const funnel = page.getByRole("button", { name: "Фильтр: Статус" });
  await funnel.click();
  await page.getByLabel("Новое", { exact: true }).uncheck();
  await funnel.click();
  const search = page.getByLabel("Поиск по задачам");
  await search.fill("Нет совпадений");
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  await expect(page.getByRole("table").getByText(firstTitle)).toHaveCount(0);
  await page.getByRole("button", { name: "Сбросить всё" }).click();
  await expect(page.getByRole("table").getByText(firstTitle)).toBeVisible();
});

test("classic sidebar pins survive reload, respect access and can be removed on mobile", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks");
  const sidebar = page.locator("#wcb-app-sidebar");
  await sidebar.getByRole("button", { name: "Закрепить «Задачи»" }).press("Enter");
  const pinned = sidebar.locator("section").filter({ has: page.getByRole("button", { name: "Закреплённые" }) });
  await expect(pinned.getByRole("link", { name: "Задачи" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Задачи" })).toHaveCount(1);
  await page.reload();
  await expect(pinned.getByRole("link", { name: "Задачи" })).toBeVisible();

  const me = "**/api/v1/auth/me";
  await page.route(me, route => route.fulfill({ json: { ...person, org_id: "test", role: "user", modules: [] } }));
  await page.reload();
  await expect(sidebar.getByRole("button", { name: "Закрепить «Сообщения»" })).toBeAttached();
  await expect(sidebar.getByRole("link", { name: "Задачи" })).toHaveCount(0);
  await expect(pinned).toHaveCount(0);
  await page.unroute(me);

  await page.setViewportSize({ width: 390, height: 720 });
  await page.reload();
  await page.getByRole("button", { name: "Меню", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Меню" });
  await drawer.getByRole("button", { name: "Открепить «Задачи»" }).click();
  await expect(drawer.getByRole("button", { name: "Закрепить «Задачи»" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Закреплённые" })).toHaveCount(0);
});
test("toolbar and shared menus", async ({ page }) => {
  await stubServices(page);
  await page.goto("/tasks?view=table");
  const toolbar = page.locator(".board-toolbar");
  const search = toolbar.getByLabel("Поиск по задачам");
  await expect(search).toBeVisible();
  await expect(toolbar.getByRole("group", {name:"Требуют внимания"})).toBeVisible();
  const bounds = await toolbar.locator(":scope > *").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
  expect(Math.max(...bounds.map(r=>r.top))).toBeLessThan(Math.min(...bounds.map(r=>r.bottom)));
  await toggleFilters(page);
  await page.getByRole("button",{name:"Проект",exact:true}).click();
  await page.getByLabel("Найти проект").fill("касс");
  await page.getByLabel("Найти проект").press("Enter");
  await expect(page).toHaveURL(/projectFilter=pilot/);
  await page.setViewportSize({width:390,height:844});
  const menu = page.getByRole("group",{name:"Фильтры задач"});
  await expect(menu).toBeInViewport({ratio:.95});
});

test("engineering manager can delete a job from the list", async ({ page }) => {
  await stubServices(page);
  const job = {
    id: "job-delete-1",
    shortId: "jobdel01",
    cardId: "eng-job-delete-1",
    title: "Лишняя заявка из пула",
    kind: "repair",
    kindLabel: "Ремонт",
    clientInOffice: false,
    status: "pool",
    assigneeName: "",
    startsAt: null,
    endsAt: null,
    waitingComment: "",
    checklist: [],
    amount: 0,
    kpi: 0,
    recommendations: "",
    clientName: "ООО Проверка",
    objectName: "Касса",
    createdAt: "2026-12-21T00:00:00Z",
  };
  let jobs = [job];
  await page.route("**/api/tasks/boards/departments", (route) => route.fulfill({
    json: { canSwitch: false, canSeeDigest: true, current: "engineering", departments: [], submitTo: [] },
  }));
  await page.route("**/api/v1/engineering/state", (route) => route.fulfill({
    json: {
      canManage: true,
      mySkills: [],
      fns: { ok: true, detail: "ok" },
      jobs,
      prompts: [],
      stats: [],
      skills: [],
      checklists: [],
    },
  }));
  await page.route("**/api/v1/engineering/jobs/job-delete-1", (route) => {
    if (route.request().method() !== "DELETE") return route.fulfill({ status: 405, json: { detail: "method" } });
    jobs = [];
    return route.fulfill({ json: { ok: true, cardId: job.cardId } });
  });
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/tasks?department=engineering");
  const desk = page.locator("[data-engineering]");
  await expect(desk.getByText("Лишняя заявка из пула")).toBeVisible();
  await desk.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(desk.getByText("Лишняя заявка из пула")).toHaveCount(0);
  await expect(desk.getByText("Заявок пока нет")).toBeVisible();
});
