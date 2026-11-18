"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api, type ModuleItem } from "@/lib/api";
import { readOfficePreference, saveOfficePreference, type InterfaceAccount } from "@/lib/office-interface";
import { tasksFetch } from "@/lib/tasks/api";
import type { BoardData } from "@/lib/tasks/types";
import { formatDueDate, overdueCardsFor } from "@/lib/tasks/utils";
import type { Workspace } from "@/lib/workspaces";
import { IconAnalytics, IconBoard, IconClients, IconContent, IconKnowledge, IconMailings, IconMessages, IconPlatform, IconSite } from "./NavIcons";
import styles from "./OfficeOverview.module.css";

const moduleIcons = {
  analytics: IconAnalytics, board: IconBoard, clients: IconClients, content: IconContent,
  knowledge: IconKnowledge, mailings: IconMailings, messages: IconMessages, sites: IconSite,
} as const;

function ModuleIcon({ id }: { id: string }) {
  const Icon = Object.prototype.hasOwnProperty.call(moduleIcons, id) ? moduleIcons[id as keyof typeof moduleIcons] : IconPlatform;
  return <span aria-hidden="true"><Icon size={17} /></span>;
}

const widgetTitles = {
  overdue: "Мои просроченные задачи",
  modules: "Модули",
  recent: "Недавние модули",
  deadlines: "Давность просрочек",
} as const;

type Widget = keyof typeof widgetTitles;
type Tile = { id: Widget; wide: boolean };
type ModuleLink = { id: string; label: string; href: string; external: boolean };
type Task = ReturnType<typeof overdueCardsFor>[number];
type Status = "loading" | "ready" | "error";

const templates: Record<"compact" | "detailed", Tile[]> = {
  compact: [{ id: "overdue", wide: false }, { id: "modules", wide: false }],
  detailed: [
    { id: "overdue", wide: false }, { id: "deadlines", wide: false },
    { id: "modules", wide: false }, { id: "recent", wide: false },
  ],
};
const widgetIds: Widget[] = ["overdue", "modules", "recent", "deadlines"];

function restoreLayout(account: InterfaceAccount): Tile[] {
  const saved = readOfficePreference(account, "overview");
  if (!Array.isArray(saved)) return templates.detailed;
  const seen = new Set<Widget>();
  return saved.filter((item): item is Tile => {
    if (!item || !widgetIds.includes(item.id) || typeof item.wide !== "boolean" || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function WidgetBody({ status, retry, children }: { status: Status; retry: () => void; children: ReactNode }) {
  if (status === "loading") return <p role="status">Загружаем…</p>;
  if (status === "error") return <div role="alert">
    <p>Не удалось загрузить данные.</p>
    <button type="button" className="btn btn-sm" onClick={retry}>Повторить</button>
  </div>;
  return children;
}

function ModuleLinks({ items, empty, onOpen }: { items: ModuleLink[]; empty: string; onOpen: (item: ModuleLink) => void }) {
  if (!items.length) return <p>{empty}</p>;
  return <ul className={styles.moduleList}>{items.map((item) => (
    <li key={item.id}>
      {item.external ? (
        <a href={item.href} target="_blank" rel="noopener noreferrer" onClick={() => onOpen(item)}><ModuleIcon id={item.id} />{item.label}<b aria-hidden>↗</b></a>
      ) : (
        <Link href={item.href} onClick={() => onOpen(item)}><ModuleIcon id={item.id} />{item.label}<b aria-hidden>›</b></Link>
      )}
    </li>
  ))}</ul>;
}

export function OfficeOverview({
  account, name, moduleLink,
}: {
  account: InterfaceAccount; name?: string; moduleLink: (module: ModuleItem) => ModuleLink;
}) {
  const [layout, setLayout] = useState(() => restoreLayout(account));
  const [draft, setDraft] = useState<Tile[] | null>(null);
  const [notice, setNotice] = useState("");
  const [modules, setModules] = useState<ModuleLink[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [moduleStatus, setModuleStatus] = useState<Status>("loading");
  const [taskStatus, setTaskStatus] = useState<Status>("loading");
  const [canSeeTasks, setCanSeeTasks] = useState(false);
  const [revision, setRevision] = useState(0);
  const [taskRevision, setTaskRevision] = useState(0);
  const [chartFocus, setChartFocus] = useState<number | null>(null);
  const [dragged, setDragged] = useState<Widget | null>(null);
  const motion = readOfficePreference(account, "motion") !== false;

  useEffect(() => {
    const change = () => {
      setModuleStatus("loading");
      setTaskStatus("loading");
      setTasks([]);
      setCanSeeTasks(false);
      setModules([]);
      setRevision((value) => value + 1);
    };
    window.addEventListener("office:workspace-changed", change);
    return () => window.removeEventListener("office:workspace-changed", change);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setModuleStatus("loading");
    const fetchOptions = { signal };
    Promise.all([
      api<ModuleItem[]>("/api/v1/modules", fetchOptions),
      api<Workspace>("/api/v1/workspaces/current", fetchOptions),
    ]).then(([items, workspace]) => {
      if (signal.aborted) return;
      const visible = workspace.active_role ? items.filter((item) => workspace.visible_modules.includes(item.id)) : items;
      setModules(visible.map(moduleLink));
      setCanSeeTasks(visible.some((item) => item.id === "board"));
      const stored = readOfficePreference(account, "overview-recent");
      setRecent(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
      setModuleStatus("ready");
    }).catch(() => {
      if (!signal.aborted) setModuleStatus("error");
    });
    return () => controller.abort();
  }, [account, moduleLink, revision]);

  useEffect(() => {
    if (!canSeeTasks) return;
    const controller = new AbortController();
    const { signal } = controller;
    setTaskStatus("loading");
    setTasks([]);
    tasksFetch("boards/current", { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Tasks request failed");
        return (await response.json()) as BoardData;
      })
      .then((data) => {
        if (signal.aborted) return;
        const columns = (data.columns ?? []).map((column) => ({
          ...column,
          cards: (column.cards ?? []).map((card) => ({ ...card, assignees: card.assignees ?? [] })),
        }));
        setTasks(overdueCardsFor(columns, account.id));
        setTaskStatus("ready");
      }).catch(() => {
        if (!signal.aborted) setTaskStatus("error");
      });
    return () => controller.abort();
  }, [account, canSeeTasks, revision, taskRevision]);

  function rememberModule(item: ModuleLink) {
    const next = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 6);
    setRecent(next);
    try { saveOfficePreference(account, "overview-recent", next); } catch { /* Navigation remains available. */ }
  }

  function move(id: Widget, destination: number) {
    setDraft((current) => {
      if (!current || destination < 0 || destination >= current.length) return current;
      const source = current.findIndex((tile) => tile.id === id);
      if (source === -1 || source === destination) return current;
      const next = [...current];
      const [tile] = next.splice(source, 1);
      next.splice(destination, 0, tile);
      return next;
    });
  }

  function saveLayout() {
    if (!draft) return;
    try {
      saveOfficePreference(account, "overview", draft);
      setLayout(draft);
      setDraft(null);
      setNotice("Раскладка сохранена.");
    } catch {
      setNotice("Браузер не сохранил раскладку.");
    }
  }

  const recentLinks = recent.flatMap((id) => modules.filter((item) => item.id === id));
  const recentModuleRetry = () => setRevision((value) => value + 1);
  const taskRetry = () => setTaskRevision((value) => value + 1);
  const week = 7 * 24 * 60 * 60 * 1000;
  const older = tasks.filter((task) => task.dueDate && Date.now() - Date.parse(task.dueDate) >= week).length;
  const bars = [{ label: "Меньше недели", count: tasks.length - older }, { label: "Неделя и больше", count: older }];
  const visible = draft ?? layout;

  function widgetContent(id: Widget) {
    if (id === "modules" || id === "recent") {
      return <WidgetBody status={moduleStatus} retry={recentModuleRetry}>
        <ModuleLinks items={id === "modules" ? modules : recentLinks} onOpen={rememberModule}
          empty={id === "modules" ? "Доступных модулей пока нет." : "Здесь появятся модули, открытые из обзора."} />
      </WidgetBody>;
    }
    if (moduleStatus !== "ready") return <WidgetBody status={moduleStatus} retry={recentModuleRetry}>{null}</WidgetBody>;
    if (!canSeeTasks) return <p>Модуль «Задачи» недоступен в этом рабочем месте.</p>;
    return <WidgetBody status={taskStatus} retry={taskRetry}>
      {!tasks.length ? <p>Просроченных задач нет.</p> : id === "deadlines" ? (
        <div className={styles.chart}>
          <div className={styles.plot} aria-hidden="true">
            {bars.map(({ label, count }, index) => (
              <span key={label} data-dim={chartFocus !== null && chartFocus !== index}
                style={{ height: Math.max(3, (count / Math.max(...bars.map((bar) => bar.count), 1)) * 100) + "%" }} />
            ))}
          </div>
          <div className={styles.legend} aria-label="Группы просрочек">
            {bars.map(({ label, count }, index) => (
              <button type="button" key={label} aria-pressed={chartFocus === index}
                onClick={() => setChartFocus(chartFocus === index ? null : index)}>
                <span>{label}</span><strong>{count}</strong>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <ul className={styles.list}>{tasks.slice(0, 5).map((task) => (
            <li key={task.id}>
              <Link href={`/tasks?view=board&card=${encodeURIComponent(task.id)}`}>{task.title}</Link>
              <small>{formatDueDate(task.dueDate)}</small>
            </li>
          ))}</ul>
          <Link href="/tasks?view=board&filter=my-overdue">Все просроченные на доске</Link>
        </>
      )}
    </WidgetBody>;
  }

  return (
    <div className={styles.overview} data-office-overview data-motion={motion ? "on" : "off"}>
      <header className={styles.header}>
        <div>
          <h1>Обзор работы</h1>
          <p>{name ? name + ", добрый день" : "Ваше рабочее пространство"}</p>
        </div>
        <button className={styles.primary} type="button" aria-expanded={draft !== null}
          onClick={() => { setDraft(draft ? null : layout); setNotice(""); }}>
          {draft ? "Закрыть редактор" : "Настроить обзор"}
        </button>
      </header>
      <p className={styles.notice} role="status">{notice}</p>
      <section className={styles.summary} aria-label="Сводка рабочего места">
        <div className={styles.summaryLead}>
          <span>Рабочее место</span>
          <strong>{moduleStatus === "ready" ? modules.length : "—"}</strong>
          <div>Доступные модули</div>
        </div>
        {canSeeTasks && <>
          <div><span>Требуют внимания</span><strong>{taskStatus === "ready" ? tasks.length : "—"}</strong><div>Мои просроченные задачи</div></div>
          <div><span>Давность</span><strong>{taskStatus === "ready" ? older : "—"}</strong><div>Просрочены на неделю и больше</div></div>
        </>}
      </section>
      <div className={styles.workspace} data-editing={draft !== null}>
        {draft && <aside className={styles.editor} aria-label="Редактор обзора">
          <div className={styles.editorHeading}><h2>Редактор обзора</h2><button type="button" className={styles.control}
            aria-label="Закрыть редактор" onClick={() => setDraft(null)}>×</button></div>
          <p>Перетаскивайте карточки за ручку или меняйте порядок стрелками.</p>
          <h3>Раскладка</h3>
          <div className={styles.presets}>
            <button className={styles.control} type="button" onClick={() => setDraft(templates.compact)}><i aria-hidden />Короткий</button>
            <button className={styles.control} type="button" onClick={() => setDraft(templates.detailed)}><i aria-hidden />Подробный</button>
          </div>
          <h3>Блоки</h3>
          <div className={styles.library}>
            {widgetIds.map((id) => {
              const added = draft.some((tile) => tile.id === id);
              return <button key={id} className={styles.control} type="button" aria-pressed={added} onClick={() => setDraft(
                added ? draft.filter((tile) => tile.id !== id) : [...draft, { id, wide: false }],
              )}><span>{widgetTitles[id]}</span><b aria-hidden>{added ? "✓" : "+"}</b></button>;
            })}
          </div>
          <div className={styles.save}>
            <button className={styles.primary} type="button" onClick={saveLayout}>Сохранить</button>
            <button className={styles.control} type="button" onClick={() => { setDraft(null); setNotice(""); }}>Отмена</button>
          </div>
        </aside>}
        <div className={styles.grid}>
          {!visible.length && <p>Добавьте блоки через настройки обзора.</p>}
          {visible.map(({ id, wide }, index) => (
            <section key={id} className={styles.tile} data-wide={wide} aria-labelledby={`widget-${id}`}
              onDragOver={(event) => { if (draft && dragged) event.preventDefault(); }}
              onDrop={(event) => { event.preventDefault(); if (draft && dragged) move(dragged, index); setDragged(null); }}>
              <h2 id={`widget-${id}`}>{widgetTitles[id]}</h2>
              {draft && <div className={styles.controls}>
                <span className={styles.handle} draggable onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", id);
                  event.dataTransfer.effectAllowed = "move";
                  setDragged(id);
                }} onDragEnd={() => setDragged(null)} aria-hidden="true">⠿</span>
                <button className={styles.control} type="button" disabled={index === 0} onClick={() => move(id, index - 1)} aria-label={`Переместить выше: ${widgetTitles[id]}`}>↑</button>
                <button className={styles.control} type="button" disabled={index === visible.length - 1} onClick={() => move(id, index + 1)} aria-label={`Переместить ниже: ${widgetTitles[id]}`}>↓</button>
                <button className={styles.control} type="button" onClick={() => setDraft(draft.map((tile) => tile.id === id ? { ...tile, wide: !wide } : tile))}>
                  {wide ? "Сузить блок" : "Расширить блок"}
                </button>
                <button className={styles.control} type="button" onClick={() => setDraft(draft.filter((tile) => tile.id !== id))}>Скрыть</button>
              </div>}
              {widgetContent(id)}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
