"use client";

import Link from "next/link";

import { describeEstimate, formatEstimate, parseEstimate } from "@/lib/tasks/estimate";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useBoard } from "./BoardProvider";
import { ChecklistEditor } from "./ChecklistEditor";
import checklistStyles from "./ChecklistEditor.module.css";
import workspaceStyles from "./TaskWorkspace.module.css";
import { CardActivity } from "./CardActivity";
import { CardComments } from "./CardComments";
import { TaskMessages } from "./TaskMessages";
import { CardMetadataFields } from "./CardMetadataFields";
import { VoiceTextarea } from "./VoiceTextarea";
import { ClientSelect, EngineerClientCard, useClientOptions } from "./ClientLink";
import { TaskCatalogField } from "./TaskCatalogField";
import { Anchored } from "./InlineCells";
import { api } from "@/lib/api";
import { tasksFetch } from "@/lib/tasks/api";
import { ChecklistTemplates } from "./ChecklistTemplates";
import { WorkBlockEditor } from "./WorkBlockEditor";
import { CLIENT_FIELD, OBJECT_FIELD } from "@/lib/tasks/department";
import { Select } from "@/components/Select";
import {
  DEFAULT_MEETING_DURATION_MIN,
  MEETING_STATUS_LABEL,
  PRIORITIES,
  PRIORITY_DEFAULT,
  PRIORITY_LEVELS,
  type CardKind,
  type MeetingStatus,
  type Priority,
} from "@/lib/tasks/types";
import {
  durationMinutes,
  endFromStartAndDuration,
  getCardProjectIds,
  initials,
  isProjectArchived,
  localPartsToUtcIso,
  utcIsoToLocalParts,
  visibleProjects,
} from "@/lib/tasks/utils";

type SaveState = "idle" | "saving" | "saved" | "error";
const CARD_TABS = [
  ["description", "Описание"],
  ["properties", "Свойства"],
  ["checklist", "Чек-лист"],
  ["comments", "Сообщения"],
  ["activity", "Лента"],
] as const;
type CardTab = (typeof CARD_TABS)[number][0];

function formatCreated(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

const FOCUSABLE =
  'a[href], button:not([tabindex="-1"]):not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CardModal() {
  const {
    board,
    selectedCardId,
    selectCard,
    updateCard,
    deleteCard,
    addAssignee,
    removeAssignee,
    addSubtask,
    addChecklist,
    reorderChecklist,
    updateSubtask,
    deleteSubtask,
    uploadAttachment,
    deleteAttachment,
    moveCard,
    boardColumns,
    createCard,
  } = useBoard();
  const clientOptions = useClientOptions();

  const found = useMemo(() => {
    if (!selectedCardId) return null;
    for (const col of board.columns) {
      const c = col.cards.find((x) => x.id === selectedCardId);
      if (c) return { card: c, column: col };
    }
    return null;
  }, [board.columns, selectedCardId]);

  const [title, setTitle] = useState("");
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const [fileDrag, setFileDrag] = useState(false);
  const fileDragDepth = useRef(0);
  const [desc, setDesc] = useState("");
  const [editingDescription, setEditingDescription] = useState(false);
  const [tab, setTab] = useState<CardTab>("description");
  const tabPrefix = useId();
  const [priority, setPriority] = useState<Priority>(PRIORITY_DEFAULT);
  const [dueDate, setDueDate] = useState("");
  const [requireReason, setRequireReason] = useState(false);
  const [pendingDueDate, setPendingDueDate] = useState<string | null>(null);
  const [dueDateReason, setDueDateReason] = useState("");
  useEffect(() => {
    let active = true;
    const load = () => { void tasksFetch("process-policy").then(r => r.ok ? r.json() : null).then(data => {
      if (active) setRequireReason(Boolean(data?.policy?.requireDueDateReason));
    }).catch(() => { if (active) setRequireReason(false); }); };
    load(); window.addEventListener("task-policy-changed", load);
    return () => { active = false; window.removeEventListener("task-policy-changed", load); };
  }, []);
  const [estimateText, setEstimateText] = useState("");
  const [kind, setKind] = useState<CardKind>("task");
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [durationMin, setDurationMin] = useState(String(DEFAULT_MEETING_DURATION_MIN));
  const [meetingStatus, setMeetingStatus] = useState<MeetingStatus>("scheduled");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [checklistBusy, setChecklistBusy] = useState(false);
  const [subtaskInput, setSubtaskInput] = useState("");
  const [assigneeError, setAssigneeError] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Заголовок растёт по тексту (field-sizing есть не во всех браузерах).
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
    };
    resize();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) { width = el.clientWidth; resize(); }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [title, found?.card.id]);
  const saveTimerRef = useRef<number | null>(null);
  type Patch = Parameters<typeof updateCard>[1];
  const saveQueue = useRef<{ tail: Promise<void>; failed: Patch | null; pending: number } | null>(null);

  const close = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && panelRef.current?.contains(active)) active.blur();
    if (!saveQueue.current?.pending) selectCard(null);
  }, [selectCard]);

  useEffect(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveQueue.current = found ? { tail: Promise.resolve(), failed: null, pending: 0 } : null;
    if (!found) return;
    setTitle(found.card.title);
    setDesc(found.card.description ?? "");
    setPriority(found.card.priority);
    setDueDate(found.card.dueDate ?? "");
    setPendingDueDate(null);
    setDueDateReason("");
    setEstimateText(found.card.estimateMin ? formatEstimate(found.card.estimateMin) : "");
    setKind(found.card.kind ?? "task");
    const fromUtc = found.card.startsAt ? utcIsoToLocalParts(found.card.startsAt) : null;
    const endUtc = found.card.endsAt ? utcIsoToLocalParts(found.card.endsAt) : null;
    const start = fromUtc?.time ?? found.card.startTime ?? "10:00";
    const end =
      endUtc?.time ??
      found.card.endTime ??
      endFromStartAndDuration(start, DEFAULT_MEETING_DURATION_MIN) ??
      "11:00";
    if (fromUtc?.date) setDueDate(fromUtc.date);
    setStartTime(start);
    setEndTime(end);
    const dur =
      found.card.startsAt && found.card.endsAt
        ? Math.round((Date.parse(found.card.endsAt) - Date.parse(found.card.startsAt)) / 60_000)
        : durationMinutes(start, end);
    setDurationMin(String(dur && dur > 0 ? dur : DEFAULT_MEETING_DURATION_MIN));
    setMeetingStatus(found.card.meetingStatus ?? "scheduled");
    setProjectIds(getCardProjectIds(found.card));
    setTagIds(found.card.tags.map((tag) => tag.id));
    setCustomFieldValues(found.card.customFieldValues ?? {});
    setSubtaskInput("");
    setAssigneeError("");
    setSaveState("idle");
    setConfirmDelete(false);
    setEditingDescription(false);
    setTab("description");
  }, [found?.card.id]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!found) return;
    const panel = panelRef.current;
    if (!panel) return;
    const origin = document.activeElement;
    const restore = origin instanceof HTMLElement && !panel.contains(origin) ? origin : null;
    panel.focus({ preventScroll: true });

    function onKey(e: KeyboardEvent) {
      if (!panel || e.defaultPrevented || document.querySelector(".ui-select__menu")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled") && !el.closest("[inert]") && el.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (restore) {
        window.setTimeout(() => {
          if (document.activeElement === document.body) restore.focus({ preventScroll: true });
        }, 0);
      }
    };
  }, [found?.card.id, close]);

  const markSaved = useCallback((ok: boolean) => {
    setSaveState(ok ? "saved" : "error");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 2200);
  }, []);

  async function persist(
    patch: Patch,
  ) {
    const queue = saveQueue.current;
    if (!found || !queue || found.card.foreign) return;
    queue.pending++;
    setSaveState("saving");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    queue.tail = queue.tail.then(async () => {
      const next = { ...queue.failed, ...patch };
      const ok = await updateCard(found.card.id, next).catch(() => false);
      queue.failed = ok ? null : next;
      queue.pending--;
      if (saveQueue.current === queue && queue.pending === 0) {
        if (ok) markSaved(true);
        else setSaveState("error");
      }
    });
    await queue.tail;
  }

  function saveEstimate() {
    if (!found) return;
    const next = parseEstimate(estimateText);
    if (next === undefined) {
      // не разобрали — вернуть сохранённое значение
      setEstimateText(found.card.estimateMin ? formatEstimate(found.card.estimateMin) : "");
      return;
    }
    setEstimateText(next ? formatEstimate(next) : "");
    if (next !== (found.card.estimateMin ?? null)) void persist({ estimateMin: next });
  }

  function meetingPatch(nextDue: string, nextStart: string, nextEnd: string) {
    return {
      dueDate: nextDue || null,
      startTime: nextStart,
      endTime: nextEnd,
      startsAt: localPartsToUtcIso(nextDue, nextStart),
      endsAt: localPartsToUtcIso(nextDue, nextEnd),
    };
  }

  function applyStart(nextStart: string) {
    setStartTime(nextStart);
    const dur = Number(durationMin) || DEFAULT_MEETING_DURATION_MIN;
    const nextEnd = endFromStartAndDuration(nextStart, dur) ?? endTime;
    setEndTime(nextEnd);
    const due = dueDate || new Date().toISOString().slice(0, 10);
    void persist(meetingPatch(due, nextStart, nextEnd));
  }

  function applyEnd(nextEnd: string) {
    setEndTime(nextEnd);
    const dur = durationMinutes(startTime, nextEnd);
    if (dur != null) setDurationMin(String(dur));
    const due = dueDate || new Date().toISOString().slice(0, 10);
    void persist(meetingPatch(due, startTime, nextEnd));
  }

  function applyDuration(raw: string) {
    setDurationMin(raw);
    const dur = Number(raw);
    if (!dur || dur <= 0) return;
    const nextEnd = endFromStartAndDuration(startTime, dur);
    if (!nextEnd) return;
    setEndTime(nextEnd);
    const due = dueDate || new Date().toISOString().slice(0, 10);
    void persist(meetingPatch(due, startTime, nextEnd));
  }

  if (!found) return null;
  const { card, column } = found;
  const isMeeting = kind === "meeting";
  const availableAssignees = board.users.filter(
    (u) => !card.assignees.some((a) => a.id === u.id),
  );
  const canAddAssignee = availableAssignees.length > 0;

  const clientField = board.customFields.find((f) => f.name === CLIENT_FIELD && !f.archived);
  const objectField = board.customFields.find((f) => f.name === OBJECT_FIELD && !f.archived);
  const otherFields = board.customFields.filter((f) => f.id !== clientField?.id && f.id !== objectField?.id);
  const doneCount = card.subtasks.filter((x) => x.done).length;

  function knownValues(fieldId: string): string[] {
    const set = new Set<string>();
    for (const col of board.columns) for (const c of col.cards) {
      const v = c.customFieldValues?.[fieldId];
      if (v) set.add(v);
    }
    return [...set].sort((x, y) => x.localeCompare(y, "ru"));
  }

  function commitField(fieldId: string, value: string) {
    const next = { ...customFieldValues, [fieldId]: value };
    setCustomFieldValues(next);
    if ((card.customFieldValues?.[fieldId] ?? "") !== value) void persist({ customFieldValues: next });
  }

  return (
    <div className={`board-modal-backdrop ${workspaceStyles.cardBackdrop}`} onClick={close}>
      <div
        ref={panelRef}
        className={`board-modal ${workspaceStyles.cardPanel}${fileDrag ? " is-file-drag" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Детали задачи"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onDragEnter={(e) => {
          if (card.foreign || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          fileDragDepth.current += 1;
          setFileDrag(true);
        }}
        onDragOver={(e) => {
          if (card.foreign || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (card.foreign || !e.dataTransfer.types.includes("Files")) return;
          fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
          if (fileDragDepth.current === 0) setFileDrag(false);
        }}
        onDrop={(e) => {
          if (card.foreign || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          fileDragDepth.current = 0;
          setFileDrag(false);
          for (const file of Array.from(e.dataTransfer.files)) {
            void uploadAttachment(card.id, file);
          }
        }}
        onPaste={(e) => {
          // Скриншот или файл из буфера уходит во вложения; обычный текст не трогаем.
          const files = Array.from(e.clipboardData?.files ?? []);
          if (card.foreign || files.length === 0) return;
          e.preventDefault();
          for (const file of files) {
            const generic = /^image\.(png|jpe?g|gif|webp)$/i.test(file.name);
            const named = generic
              ? new File(
                  [file],
                  `Скриншот ${new Date().toLocaleString("ru-RU").replace(/[/:,]/g, ".").replace(/\s+/g, " ")}.${file.type.split("/")[1] || "png"}`,
                  { type: file.type },
                )
              : file;
            void uploadAttachment(card.id, named);
          }
        }}
      >
        <header className={`cm-head ${checklistStyles.header}`}>
          <div className="cm-head__main">
            <textarea
              id="board-card-title"
              ref={titleRef}
              className="board-modal__title"
              rows={1}
              value={title}
              readOnly={!!card.foreign}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              onBlur={() => {
                const t = title.trim();
                if (t && t !== card.title) void persist({ title: t });
                else setTitle(card.title);
              }}
              aria-label={isMeeting ? "Название встречи" : "Название задачи"}
            />
            {card.author ? (
              <p className="cm-head__meta">
                {card.author.name}, {formatCreated(card.author.createdAt)}
              </p>
            ) : null}
            {card.description?.match(/\/tasks\?view=recurring&schedule=[a-f0-9-]{36}/)?.[0] ? <Link href={card.description.match(/\/tasks\?view=recurring&schedule=[a-f0-9-]{36}/)![0]}>Повторение задачи</Link> : null}
          </div>
          <div className="cm-head__actions">
            <span className="board-save" data-state={saveState} aria-live="polite">
              {saveState === "saving"
                ? "Сохранение…"
                : saveState === "saved"
                  ? "Сохранено"
                  : saveState === "error"
                    ? "Ошибка"
                    : ""}
            </span>
              <Anchored
              label="Действия"
              trigger={(t) => (
                <button type="button" className="btn-ghost cm-actions-btn" aria-expanded={t.open} aria-haspopup="menu" onClick={t.onClick}>
                  Действия
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            >
              {(closeMenu) => (
                <div className="ic-list" role="menu" aria-label="Действия">
                  <button type="button" role="menuitem" className="ic-option" onClick={() => {
                    void navigator.clipboard?.writeText(`${window.location.origin}/tasks/?card=${card.id}`);
                    closeMenu();
                  }}>Копировать ссылку</button>
                  {!card.foreign ? <button type="button" role="menuitem" className="ic-option" onClick={() => {
                    closeMenu();
                    void createCard({
                      kind: card.kind ?? "task",
                      title: `${card.title} (копия)`,
                      description: card.description,
                      dueDate: card.dueDate,
                      priority: card.priority,
                      estimateMin: card.estimateMin,
                      projectIds: getCardProjectIds(card),
                      assigneeIds: card.assignees.map((a) => a.id),
                      tagIds: card.tags.map((tg) => tg.id),
                      customFieldValues: card.customFieldValues,
                      subtaskTitles: card.subtasks.map((s) => s.title),
                      columnId: column.id,
                    }).then((id) => selectCard(id));
                  }}>Клонировать</button> : null}
                  {!card.foreign ? <button type="button" role="menuitem" className="ic-option ic-option--danger" onClick={() => {
                    if (!confirmDelete) { setConfirmDelete(true); return; }
                    void deleteCard(card.id).then((removed) => {
                      if (!removed) return;
                      void api(`/api/v1/engineering/jobs/by-card/${encodeURIComponent(card.id)}`, { method: "DELETE" })
                        .then(() => window.dispatchEvent(new Event("engineering:jobs-changed")))
                        .catch(() => undefined);
                    });
                    closeMenu();
                    close();
                  }}>
                    {confirmDelete ? (isMeeting ? "Точно удалить встречу?" : "Точно удалить задачу?") : (isMeeting ? "Удалить встречу" : "Удалить задачу")}
                  </button> : null}
                </div>
              )}
            </Anchored>
            <button type="button" className="board-modal__close" onClick={close} aria-label="Закрыть">
              ×
            </button>
          </div>
        </header>

        {saveState === "error" ? (
          <div role="alert" className={workspaceStyles.saveError}>
            <span>Изменения не сохранились.</span>
            <button type="button" className="btn-ghost" onClick={() => void persist({})}>Повторить</button>
          </div>
        ) : null}

        <div className={workspaceStyles.cardTabs} role="tablist" aria-label="Разделы задачи">
          {CARD_TABS.map(([id, label], index) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabPrefix + "-tab-" + id}
              aria-controls={tabPrefix + "-panel-" + id}
              aria-selected={tab === id}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                const last = CARD_TABS.length - 1;
                const tabsByKey: Partial<Record<string, number>> = {
                  ArrowLeft: index === 0 ? last : index - 1,
                  ArrowRight: index === last ? 0 : index + 1,
                  Home: 0,
                  End: last,
                };
                const target = tabsByKey[event.key];
                if (target === undefined) return;
                event.preventDefault();
                const [next] = CARD_TABS[target]!;
                setTab(next);
                document.getElementById(tabPrefix + "-tab-" + next)?.focus();
              }}
            >
              {label}
              {id === "checklist" && card.subtasks.length > 0 ? (
                <span className={workspaceStyles.tabCount}>{doneCount}/{card.subtasks.length}</span>
              ) : null}
            </button>
          ))}
        </div>

        {card.foreign ? (
          <p className={workspaceStyles.foreignNotice}>
            Задачу ведёт «{card.foreign.departmentTitle}», сейчас: {card.foreign.statusTitle}. Здесь можно следить за ходом и писать в обсуждении.
          </p>
        ) : null}
        <section
          className={workspaceStyles.cardPane}
          role="tabpanel"
          id={tabPrefix + "-panel-description"}
          aria-labelledby={tabPrefix + "-tab-description"}
          hidden={tab !== "description"}
          tabIndex={0}
        >
          <div className={workspaceStyles.descriptionHeader}>
            <h3 className="cm-title">Описание</h3>
            {!card.foreign ? (
              <button type="button" className="btn-ghost" onClick={() => setEditingDescription(!editingDescription)}>
                {editingDescription ? "Готово" : "Изменить"}
              </button>
            ) : null}
          </div>
          {editingDescription ? (
            <VoiceTextarea
              className={`input ${workspaceStyles.cardDescription}`}
              rows={5}
              aria-label="Описание"
              autoFocus
              value={desc}
              onChange={setDesc}
              onBlur={() => {
                const next = desc.trim() || null;
                if (next !== (card.description ?? null)) void persist({ description: next });
              }}
              placeholder={isMeeting ? "Тема, ссылка на созвон, заметки" : "Что нужно сделать и что известно"}
            />
          ) : (
            <p className={desc.trim() ? workspaceStyles.descriptionText : "muted"}>
              {desc.trim() ? desc : "Описания пока нет"}
            </p>
          )}
          {!card.foreign || card.attachments.length ? (
            <section className={workspaceStyles.cardFiles}>
              <div className="board-field">
                <h3 className="cm-title">Файлы</h3>
                <ul className="board-files">
                  {card.attachments.map((a) => (
                    <li key={a.id}>
                      <a href={`/api/tasks/attachments/${a.id}`} target="_blank" rel="noreferrer">
                        {a.originalName}
                      </a>
                      {!card.foreign ? <button
                        type="button"
                        className="board-icon-btn"
                        aria-label={`Удалить файл «${a.originalName}»`}
                        onClick={() => void deleteAttachment(a.id)}
                      >
                        ×
                      </button> : null}
                    </li>
                  ))}
                </ul>
                {!card.foreign ? <label className="board-file-input">
                  <span className="btn-ghost">Прикрепить файл</span>
                  <input
                    type="file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadAttachment(card.id, file);
                      e.target.value = "";
                    }}
                  />
                </label> : null}
              </div>
            </section>
          ) : null}
        </section>
        <section
          className={workspaceStyles.cardPane}
          role="tabpanel"
          id={tabPrefix + "-panel-properties"}
          aria-labelledby={tabPrefix + "-tab-properties"}
          hidden={tab !== "properties"}
          tabIndex={0}
          {...(card.foreign ? ({ inert: "" } as Record<string, unknown>) : {})}
        >
          <section className={workspaceStyles.cardProperties} aria-label="Основное">
            <div className="cm-row">
              <span className="cm-row__label">Статус</span>
              <div className="cm-row__value">
                {isMeeting ? (
                  <Select
                    aria-label="Статус встречи"
                    value={meetingStatus}
                    onChange={(v) => {
                      const s = v as MeetingStatus;
                      setMeetingStatus(s);
                      void persist({ meetingStatus: s });
                    }}
                    options={(Object.keys(MEETING_STATUS_LABEL) as MeetingStatus[]).map((s) => ({
                      value: s,
                      label: MEETING_STATUS_LABEL[s],
                    }))}
                  />
                ) : (
                  <Select
                    aria-label="Стадия"
                    value={column.id}
                    onChange={(v) => {
                      if (v === column.id) return;
                      const target = board.columns.find((c) => c.id === v);
                      void moveCard(card.id, v, target?.cards.length ?? 0);
                    }}
                    options={boardColumns.map((c) => ({ value: c.id, label: c.title }))}
                  />
                )}
              </div>
            </div>

            {clientOptions ? (
              <div className="cm-row">
                <span className="cm-row__label">Клиент из базы</span>
                <div className="cm-row__value">
                  <ClientSelect
                    options={clientOptions}
                    value={card.clientId ?? null}
                    onChange={(id) => void persist({ clientId: id })}
                  />
                </div>
              </div>
            ) : null}

            {!isMeeting ? (
              <div className="cm-row">
                <span className="cm-row__label">Товар</span>
                <div className="cm-row__value">
                  <TaskCatalogField clientId={card.clientId ?? null} taskId={card.id}
                    item={card.catalogItem ?? null} onChange={(catalogItem) => void persist({ catalogItem })} />
                </div>
              </div>
            ) : null}

            {clientField ? (
              <div className="cm-row">
                <span className="cm-row__label">{clientField.name}</span>
                <div className="cm-row__value">
                  <input
                    className="input"
                    list="cm-clients"
                    value={customFieldValues[clientField.id] ?? ""}
                    placeholder="Не указан"
                    aria-label={clientField.name}
                    onChange={(e) => setCustomFieldValues((prev) => ({ ...prev, [clientField.id]: e.target.value }))}
                    onBlur={(e) => commitField(clientField.id, e.target.value.trim())}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  />
                  <datalist id="cm-clients">{knownValues(clientField.id).map((v) => <option key={v} value={v} />)}</datalist>
                </div>
              </div>
            ) : null}

            {objectField ? (
              <div className="cm-row">
                <span className="cm-row__label">{objectField.name}</span>
                <div className="cm-row__value">
                  <input
                    className="input"
                    list="cm-objects"
                    value={customFieldValues[objectField.id] ?? ""}
                    placeholder="Не указан"
                    aria-label={objectField.name}
                    onChange={(e) => setCustomFieldValues((prev) => ({ ...prev, [objectField.id]: e.target.value }))}
                    onBlur={(e) => commitField(objectField.id, e.target.value.trim())}
                    onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  />
                  <datalist id="cm-objects">{knownValues(objectField.id).map((v) => <option key={v} value={v} />)}</datalist>
                </div>
              </div>
            ) : null}

            <div className="cm-row">
              <span className="cm-row__label">{isMeeting ? "Участники" : "Ответственные"}</span>
              <div className="cm-row__value">
                <div className="board-assignees">
                  {card.assignees.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="board-assignee"
                      onClick={() => void removeAssignee(card.id, a.id)}
                      aria-label={`Снять ${a.name}`}
                    >
                      <span className="board-avatar" style={{ background: a.avatarColor }}>
                        {initials(a.name)}
                      </span>
                      <span>{a.name}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  ))}
                  {canAddAssignee ? (
                    <Select
                      className="board-assignee-select"
                      aria-label={isMeeting ? "Добавить участника" : "Добавить ответственного"}
                      value=""
                      placeholder={card.assignees.length ? "Добавить" : "Не назначен"}
                      clearAfterSelect
                      onChange={async (id) => {
                        if (!id) return;
                        const ok = await addAssignee(card.id, id);
                        setAssigneeError(ok ? "" : "Не удалось добавить");
                      }}
                      options={availableAssignees.map((u) => ({ value: u.id, label: u.name }))}
                    />
                  ) : null}
                </div>
                {assigneeError ? <p className="error">{assigneeError}</p> : null}
              </div>
            </div>

            <div className="cm-row">
              <span className="cm-row__label">{isMeeting ? "Дата" : "Срок"}</span>
              <div className="cm-row__value">
                <input
                  type="date"
                  className="input"
                  aria-label={isMeeting ? "Дата встречи" : "Срок задачи"}
                  value={pendingDueDate ?? dueDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (!isMeeting && requireReason && card.dueDate && next !== card.dueDate) {
                      setPendingDueDate(next);
                      setDueDateReason("");
                      return;
                    }
                    setPendingDueDate(null);
                    setDueDate(next);
                    if (isMeeting && next) void persist(meetingPatch(next, startTime, endTime));
                    else void persist({ dueDate: next || null });
                  }}
                />
                {pendingDueDate !== null ? <div>
                  <label>Причина переноса срока<textarea className="input" value={dueDateReason} onChange={e => setDueDateReason(e.target.value)} maxLength={2000} /></label>
                  <button type="button" className="btn-ghost" disabled={!dueDateReason.trim()} onClick={() => {
                    const next = pendingDueDate;
                    setDueDate(next); setPendingDueDate(null);
                    void persist({ dueDate: next || null, dueDateReason: dueDateReason.trim() });
                  }}>Сохранить срок</button>
                  <button type="button" className="btn-ghost" onClick={() => setPendingDueDate(null)}>Отмена</button>
                </div> : null}
              </div>
            </div>

            {isMeeting ? (
              <div className="cm-row">
                <span className="cm-row__label">Время</span>
                <div className="cm-row__value cm-row__value--inline">
                  <input type="time" className="input" aria-label="Начало" value={startTime} onChange={(e) => applyStart(e.target.value)} />
                  <input type="time" className="input" aria-label="Конец" value={endTime} onChange={(e) => applyEnd(e.target.value)} />
                  <input type="number" className="input" aria-label="Длительность, мин" min={15} step={15} value={durationMin} onChange={(e) => applyDuration(e.target.value)} />
                </div>
              </div>
            ) : (
              <div className="cm-row">
                <span className="cm-row__label">Приоритет</span>
                <div className="cm-row__value">
                  <Select
                    aria-label="Приоритет"
                    value={String(priority)}
                    onChange={(v) => {
                      const p = Number(v) as Priority;
                      setPriority(p);
                      void persist({ priority: p });
                    }}
                    options={PRIORITY_LEVELS.map((p) => ({ value: String(p), label: PRIORITIES[p].label }))}
                  />
                </div>
              </div>
            )}
          </section>

          {!clientOptions && card.clientId ? (
            <EngineerClientCard cardId={card.id} clientId={card.clientId} />
          ) : null}
          {card.kind === "task" && !card.foreign && card.workBlock !== undefined ? (
            <WorkBlockEditor key={card.id} block={card.workBlock} saving={saveState === "saving"} onSave={(workBlock) => void persist({ workBlock })} />
          ) : null}
          <div className={workspaceStyles.cardExtra}>
            <label className="board-field">
              <span>Тип</span>
              <Select
                aria-label="Тип карточки"
                value={kind}
                onChange={(v) => {
                  const next = v as CardKind;
                  setKind(next);
                  if (next === "meeting") {
                    const due = dueDate || new Date().toISOString().slice(0, 10);
                    if (!dueDate) setDueDate(due);
                    void persist({ kind: "meeting", meetingStatus, ...meetingPatch(due, startTime, endTime) });
                  } else {
                    void persist({ kind: "task" });
                  }
                }}
                options={[
                  { value: "task", label: "Задача" },
                  { value: "meeting", label: "Встреча" },
                ]}
              />
            </label>

            {!isMeeting && (
              <label className="board-field">
                <span>Оценка</span>
                <input
                  className="input"
                  value={estimateText}
                  onChange={(e) => setEstimateText(e.target.value)}
                  onBlur={saveEstimate}
                  onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
                  placeholder="3д, 2ч 30м, 45м"
                  aria-invalid={parseEstimate(estimateText) === undefined}
                  autoComplete="off"
                />
                {(() => {
                  const hint = describeEstimate(estimateText);
                  return hint ? (
                    <small className={hint.ok ? "board-muted" : "board-field__error"} role="status">
                      {hint.text}
                    </small>
                  ) : null;
                })()}
              </label>
            )}

            {board.projects.length > 0 ? (
              <div className="board-field">
                <span>Проекты</span>
                <div className="board-projects">
                  {projectIds.map((id) => {
                    const p = board.projects.find((x) => x.id === id);
                    if (!p) return null;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="board-project-tag"
                        style={{ backgroundColor: `${p.color}22`, color: p.color }}
                        onClick={() => {
                          const next = projectIds.filter((pid) => pid !== p.id);
                          setProjectIds(next);
                          void persist({ projectIds: next });
                        }}
                        aria-label={`Убрать проект «${p.title}»`}
                      >
                        <span>
                          {p.title}
                          {isProjectArchived(p.status) ? " (архив)" : ""}
                        </span>
                        <span aria-hidden="true">×</span>
                      </button>
                    );
                  })}
                  {visibleProjects(board.projects).some((p) => !projectIds.includes(p.id)) ? (
                    <Select
                      className="board-assignee-select"
                      aria-label="Добавить проект"
                      value=""
                      placeholder={projectIds.length === 0 ? "Выбрать проект" : "Добавить"}
                      clearAfterSelect
                      onChange={(id) => {
                        if (!id) return;
                        const next = [...projectIds, id];
                        setProjectIds(next);
                        void persist({ projectIds: next });
                      }}
                      options={visibleProjects(board.projects)
                        .filter((p) => !projectIds.includes(p.id))
                        .map((p) => ({ value: p.id, label: p.title, color: p.color }))}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}

            <CardMetadataFields
              tags={board.tags}
              fields={otherFields}
              tagIds={tagIds}
              values={customFieldValues}
              onTagsChange={(ids) => {
                setTagIds(ids);
                void persist({ tagIds: ids });
              }}
              onValueChange={(fieldId, value) =>
                setCustomFieldValues((prev) => ({ ...prev, [fieldId]: value }))
              }
              onValueCommit={(fieldId, value) => commitField(fieldId, value)}
            />
          </div>
        </section>
        <section
          className={workspaceStyles.cardPane}
          role="tabpanel"
          id={tabPrefix + "-panel-checklist"}
          aria-labelledby={tabPrefix + "-tab-checklist"}
          hidden={tab !== "checklist"}
          tabIndex={0}
          {...(card.foreign ? ({ inert: "" } as Record<string, unknown>) : {})}
        >
          <div className="cm-check-head">
            <h3 className="cm-title">Чек-лист</h3>
            {card.subtasks.length ? (
              <span className="cm-check-count">{doneCount} из {card.subtasks.length}</span>
            ) : null}

          </div>
          <ChecklistTemplates titles={card.subtasks.map((s) => s.title)} disabled={checklistBusy}
            onApply={async (titles) => {
              setChecklistBusy(true);
              try { return await addChecklist(card.id, titles); } finally { setChecklistBusy(false); }
            }} />
          {card.subtasks.length ? (
            <div className="cm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={card.subtasks.length} aria-valuenow={doneCount} aria-label="Выполнено пунктов">
              <span style={{ width: `${(doneCount / card.subtasks.length) * 100}%` }} />
            </div>
          ) : null}
          <ChecklistEditor items={card.subtasks} disabled={checklistBusy}
            onRename={(id, title) => updateSubtask(id, { title })}
            onToggle={(id, done) => updateSubtask(id, { done })}
            onDelete={deleteSubtask}
            onMove={async (id, offset) => {
              const ids = card.subtasks.map((s) => s.id);
              const index = ids.indexOf(id);
              const next = index + offset;
              if (index < 0 || next < 0 || next >= ids.length) return false;
              [ids[index], ids[next]] = [ids[next]!, ids[index]!];
              return reorderChecklist(card.id, ids);
            }} />
          <div className="board-inline-actions">
            <input
              className="input"
              value={subtaskInput}
              onChange={(e) => setSubtaskInput(e.target.value)}
              placeholder="Новый пункт"
              aria-label="Новый пункт чек-листа"
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const t = subtaskInput.trim();
                if (!t) return;
                void addSubtask(card.id, t).then(() => setSubtaskInput(""));
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const t = subtaskInput.trim();
                if (!t) return;
                void addSubtask(card.id, t).then(() => setSubtaskInput(""));
              }}
            >
              Добавить
            </button>
          </div>
        </section>
        <section
          className={workspaceStyles.cardPane}
          role="tabpanel"
          id={tabPrefix + "-panel-comments"}
          aria-labelledby={tabPrefix + "-tab-comments"}
          hidden={tab !== "comments"}
          tabIndex={0}
        >
          <TaskMessages key={`messages-${card.id}`} cardId={card.id} active={tab === "comments"} />
          <h3>Ранее в комментариях</h3>
          <CardComments key={`comments-${card.id}`} cardId={card.id} readOnly />
        </section>
        <section
          className={workspaceStyles.cardPane}
          role="tabpanel"
          id={tabPrefix + "-panel-activity"}
          aria-labelledby={tabPrefix + "-tab-activity"}
          hidden={tab !== "activity"}
          tabIndex={0}
        >
          {tab === "activity" ? <CardActivity key={card.id} cardId={card.id} /> : null}
        </section>
      </div>
    </div>
  );
}
