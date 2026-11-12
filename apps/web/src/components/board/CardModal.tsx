"use client";

import { describeEstimate, formatEstimate, parseEstimate } from "@/lib/tasks/estimate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBoard } from "./BoardProvider";
import { CardComments } from "./CardComments";
import { CardMetadataFields } from "./CardMetadataFields";
import { VoiceTextarea } from "./VoiceTextarea";
import { Anchored } from "./InlineCells";
import { tasksFetch } from "@/lib/tasks/api";
import { CHECKLIST_TEMPLATES } from "@/lib/tasks/checklist-templates";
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
type Mark = { who: string; at: number };
type LogItem = { action: string; actorName: string; createdAt: number; meta: Record<string, unknown> | null };

/** Кто и когда отметил пункт: по журналу действий карточки, от старых событий к новым. */
function marksFromLog(items: LogItem[]): Record<string, Mark> {
  const marks: Record<string, Mark> = {};
  for (const it of [...items].sort((a, b) => a.createdAt - b.createdAt)) {
    const title = typeof it.meta?.subtaskTitle === "string" ? it.meta.subtaskTitle : null;
    if (!title) continue;
    if (it.action === "subtask_done") marks[title] = { who: it.actorName, at: it.createdAt };
    else if (it.action === "subtask_undone") delete marks[title];
  }
  return marks;
}

function formatMark(m: Mark): string {
  const ms = m.at > 1e12 ? m.at : m.at * 1000;
  const d = new Date(ms);
  const date = d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${m.who}, ${date}, ${time}`;
}

function formatCreated(unixSec: number): string {
  return new Date(unixSec * 1000).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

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
    updateSubtask,
    deleteSubtask,
    uploadAttachment,
    deleteAttachment,
    moveCard,
    boardColumns,
    createCard,
  } = useBoard();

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
  const [priority, setPriority] = useState<Priority>(PRIORITY_DEFAULT);
  const [dueDate, setDueDate] = useState("");
  const [estimateText, setEstimateText] = useState("");
  const [kind, setKind] = useState<CardKind>("task");
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [durationMin, setDurationMin] = useState(String(DEFAULT_MEETING_DURATION_MIN));
  const [meetingStatus, setMeetingStatus] = useState<MeetingStatus>("scheduled");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [subtaskInput, setSubtaskInput] = useState("");
  const [assigneeError, setAssigneeError] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Заголовок растёт по тексту (field-sizing есть не во всех браузерах).
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  });
  const saveTimerRef = useRef<number | null>(null);
  const openedRef = useRef<string | null>(null);

  const close = useCallback(() => {
    selectCard(null);
  }, [selectCard]);

  useEffect(() => {
    if (!found) {
      openedRef.current = null;
      return;
    }
    const isNew = openedRef.current !== found.card.id;
    openedRef.current = found.card.id;
    setTitle(found.card.title);
    setDesc(found.card.description ?? "");
    setPriority(found.card.priority);
    setDueDate(found.card.dueDate ?? "");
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
    if (isNew) {
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
    }
  }, [found?.card.id]);

  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const loadMarks = useCallback(async (cardId: string) => {
    try {
      const res = await tasksFetch(`activity?cardId=${encodeURIComponent(cardId)}&limit=200`);
      if (!res.ok) return;
      setMarks(marksFromLog((await res.json()) as LogItem[]));
    } catch {
      /* без журнала пункты просто остаются без подписи */
    }
  }, []);
  useEffect(() => {
    setMarks({});
    if (found?.card.id) void loadMarks(found.card.id);
  }, [found?.card.id, loadMarks]);

  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!found) return;
    const panel = panelRef.current;
    if (!panel) return;

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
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
      const restore = restoreFocusRef.current;
      if (restore && typeof restore.focus === "function") {
        window.setTimeout(() => restore.focus(), 0);
      }
    };
  }, [found, close]);

  const markSaved = useCallback((ok: boolean) => {
    setSaveState(ok ? "saved" : "error");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => setSaveState("idle"), 2200);
  }, []);

  async function persist(
    patch: Parameters<typeof updateCard>[1],
  ) {
    if (!found) return;
    setSaveState("saving");
    const ok = await updateCard(found.card.id, patch);
    markSaved(ok);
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
    <div className="board-modal-backdrop" onClick={close} role="presentation">
      <div
        ref={panelRef}
        className={fileDrag ? "board-modal is-file-drag" : "board-modal"}
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-card-title"
        onClick={(e) => e.stopPropagation()}
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          fileDragDepth.current += 1;
          setFileDrag(true);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
          if (fileDragDepth.current === 0) setFileDrag(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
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
          if (files.length === 0) return;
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
        <header className="cm-head">
          <div className="cm-head__main">
            <textarea
              id="board-card-title"
              ref={titleRef}
              className="board-modal__title"
              rows={1}
              value={title}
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
                  <button type="button" role="menuitem" className="ic-option" onClick={() => {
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
                  }}>Клонировать</button>
                  <button type="button" role="menuitem" className="ic-option ic-option--danger" onClick={() => {
                    if (!confirmDelete) { setConfirmDelete(true); return; }
                    void deleteCard(card.id);
                    closeMenu();
                    close();
                  }}>
                    {confirmDelete ? (isMeeting ? "Точно удалить встречу?" : "Точно удалить задачу?") : (isMeeting ? "Удалить встречу" : "Удалить задачу")}
                  </button>
                </div>
              )}
            </Anchored>
            <button type="button" className="board-modal__close" onClick={close} aria-label="Закрыть">
              ×
            </button>
          </div>
        </header>

        <div className="board-modal__body">
          {card.foreign ? (
            <p className="board-muted">
              Задачу ведёт «{card.foreign.departmentTitle}», сейчас: {card.foreign.statusTitle}. Здесь можно следить за ходом и писать в обсуждении.
            </p>
          ) : null}
          <div
            className="cm-main"
            {...(card.foreign ? ({ inert: "" } as Record<string, unknown>) : {})}
          >
            <section className="cm-card cm-props" aria-label="Основное">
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
                    value={dueDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDueDate(next);
                      if (isMeeting && next) void persist(meetingPatch(next, startTime, endTime));
                      else void persist({ dueDate: next || null });
                    }}
                  />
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

            <section className="cm-card" aria-label="Описание">
              <h3 className="cm-title">Описание</h3>
              <VoiceTextarea
                className="input"
                rows={3}
                value={desc}
                onChange={setDesc}
                onBlur={() => {
                  const next = desc.trim() || null;
                  if (next !== (card.description ?? null)) void persist({ description: next });
                }}
                placeholder={isMeeting ? "Тема, ссылка на созвон, заметки" : "Что нужно сделать и что известно"}
              />
            </section>

            <section className="cm-card" aria-label="Чек-лист">
              <div className="cm-check-head">
                <h3 className="cm-title">Чек-лист</h3>
                {card.subtasks.length ? (
                  <span className="cm-check-count">{doneCount} из {card.subtasks.length}</span>
                ) : null}
                <Anchored
                  label="Шаблоны чек-листов"
                  trigger={(t) => (
                    <button type="button" className="btn-ghost cm-template-btn" aria-expanded={t.open} onClick={t.onClick}>
                      Из шаблона
                    </button>
                  )}
                >
                  {(closeMenu) => (
                    <div className="ic-list" role="menu" aria-label="Шаблоны чек-листов">
                      {CHECKLIST_TEMPLATES.map((tpl) => (
                        <button key={tpl.id} type="button" role="menuitem" className="ic-option" onClick={async () => {
                          closeMenu();
                          for (const item of tpl.items) await addSubtask(card.id, item);
                        }}>
                          {tpl.title}
                          <span className="cm-tpl-count">{tpl.items.length} пунктов</span>
                        </button>
                      ))}
                    </div>
                  )}
                </Anchored>
              </div>
              {card.subtasks.length ? (
                <div className="cm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={card.subtasks.length} aria-valuenow={doneCount} aria-label="Выполнено пунктов">
                  <span style={{ width: `${(doneCount / card.subtasks.length) * 100}%` }} />
                </div>
              ) : null}
              <ul className="cm-items">
                {card.subtasks.map((s) => (
                  <li key={s.id}>
                    <label className="board-check">
                      <input
                        type="checkbox"
                        checked={s.done}
                        onChange={(e) => void updateSubtask(s.id, { done: e.target.checked }).then(() => loadMarks(card.id))}
                      />
                      <span className="cm-item-text">
                        <span className={s.done ? "is-done" : undefined}>{s.title}</span>
                        {s.done && marks[s.title] ? <small className="cm-item-mark">{formatMark(marks[s.title]!)}</small> : null}
                      </span>
                    </label>
                    <button type="button" className="board-icon-btn" aria-label="Удалить пункт" onClick={() => void deleteSubtask(s.id)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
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

            <details className="cm-more">
              <summary>Дополнительно</summary>
              <div className="cm-more__body">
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

                <div className="board-field">
                  <span>Файлы</span>
                  <ul className="board-files">
                    {card.attachments.map((a) => (
                      <li key={a.id}>
                        <a href={`/api/tasks/attachments/${a.id}`} target="_blank" rel="noreferrer">
                          {a.originalName}
                        </a>
                        <button
                          type="button"
                          className="board-icon-btn"
                          aria-label={`Удалить файл «${a.originalName}»`}
                          onClick={() => void deleteAttachment(a.id)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                  <label className="board-file-input">
                    <span className="btn-ghost">Прикрепить файл</span>
                    <input
                      type="file"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadAttachment(card.id, file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </div>
            </details>
          </div>

          <section className="cm-card cm-comments" aria-label="Комментарии">
            <h3 className="cm-title">Комментарии</h3>
            <CardComments cardId={card.id} />
          </section>
        </div>
      </div>
    </div>
  );
}
