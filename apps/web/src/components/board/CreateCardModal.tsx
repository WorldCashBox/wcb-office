"use client";

import { describeEstimate, formatEstimate, parseEstimate } from "@/lib/tasks/estimate";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChecklistEditor } from "./ChecklistEditor";
import { CHECKLIST_TEMPLATES } from "@/lib/tasks/checklist-templates";
import { Select } from "@/components/Select";
import {
  DEFAULT_MEETING_DURATION_MIN,
  PRIORITIES,
  PRIORITY_DEFAULT,
  PRIORITY_LEVELS,
  type Priority,
} from "@/lib/tasks/types";
import {
  durationMinutes,
  endFromStartAndDuration,
  initials,
  localPartsToUtcIso,
  toIsoDate,
  visibleProjects,
} from "@/lib/tasks/utils";
import { useBoard } from "./BoardProvider";
import { useTasksAccess } from "./useTasksAccess";
import { CardMetadataFields } from "./CardMetadataFields";
import { ClientSelect, useClientOptions } from "./ClientLink";
import { VoiceTextarea } from "./VoiceTextarea";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CreateCardModal() {
  const {
    board,
    filters,
    createIntent,
    closeCreate,
    createCard,
    submitToDepartment,
    selectCard,
  } = useBoard();
  const access = useTasksAccess();
  // В режиме «все отделы» руководитель сам выбирает колонку нужной доски, отдельный выбор отдела не нужен.
  const submitTargets = access && access.current !== "all" ? access.submitTo : [];
  const [targetDept, setTargetDept] = useState("");
  const clientOptions = useClientOptions();
  const [clientId, setClientId] = useState<string | null>(null);

  const isMeeting = createIntent?.kind === "meeting";
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [estimateText, setEstimateText] = useState("");
  const parsedEstimate = parseEstimate(estimateText);
  const estimate = parsedEstimate ?? null;
  const [startTime, setStartTime] = useState("10:00");
  const [endTime, setEndTime] = useState("11:00");
  const [durationMin, setDurationMin] = useState(String(DEFAULT_MEETING_DURATION_MIN));
  const [priority, setPriority] = useState<Priority>(PRIORITY_DEFAULT);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<string[]>([]);
  const [subtaskInput, setSubtaskInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!createIntent) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    setTitle("");
    setDesc("");
    setTargetDept("");
    setClientId(null);
    setEstimateText("");
    setDueDate(createIntent.dueDate ?? (createIntent.kind === "meeting" ? toIsoDate(new Date()) : ""));
    setStartTime("10:00");
    const end = endFromStartAndDuration("10:00", DEFAULT_MEETING_DURATION_MIN) ?? "11:00";
    setEndTime(end);
    setDurationMin(String(DEFAULT_MEETING_DURATION_MIN));
    setPriority(PRIORITY_DEFAULT);
    const preProject =
      filters.projectId && filters.projectId !== "__none__" ? [filters.projectId] : [];
    setProjectIds(preProject);
    setTagIds([]);
    setCustomFieldValues({});
    setAssigneeIds(filters.assigneeId ? [filters.assigneeId] : []);
    setSubtasks([]);
    setSubtaskInput("");
    setSubmitting(false);
    setError("");

    return () => {
      document.body.style.overflow = prev;
    };
  }, [createIntent, filters.assigneeId, filters.projectId]);

  useEffect(() => {
    if (!createIntent) return;
    const panel = panelRef.current;
    if (!panel) return;
    const focusables = panel.querySelectorAll<HTMLElement>(FOCUSABLE);
    focusables[0]?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCreate();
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
  }, [createIntent, closeCreate]);

  const availableAssignees = useMemo(
    () => board.users.filter((u) => !assigneeIds.includes(u.id)),
    [board.users, assigneeIds],
  );

  function applyStart(next: string) {
    setStartTime(next);
    const dur = Number(durationMin) || DEFAULT_MEETING_DURATION_MIN;
    const end = endFromStartAndDuration(next, dur);
    if (end) setEndTime(end);
  }

  function applyEnd(next: string) {
    setEndTime(next);
    const dur = durationMinutes(startTime, next);
    if (dur != null) setDurationMin(String(dur));
  }

  function applyDuration(raw: string) {
    setDurationMin(raw);
    const dur = Number(raw);
    if (!dur || dur <= 0) return;
    const end = endFromStartAndDuration(startTime, dur);
    if (end) setEndTime(end);
  }

  function addDraftSubtask() {
    const t = subtaskInput.trim();
    if (!t) return;
    setSubtasks((prev) => [...prev, t]);
    setSubtaskInput("");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || submitting || !createIntent) return;
    if (isMeeting && !dueDate) {
      setError("Укажите дату встречи");
      return;
    }
    if (isMeeting && !startTime) {
      setError("Укажите время начала");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const target = !isMeeting ? submitTargets.find((d) => d.key === targetDept) : undefined;
      if (target) {
        await submitToDepartment({
          department: target.key,
          departmentTitle: target.title,
          subtaskTitles: subtasks,
          title: t,
          description: desc.trim() || null,
          dueDate: dueDate || null,
          estimateMin: estimate,
          clientId,
          priority,
        });
        closeCreate();
        return;
      }
      const id = await createCard({
        kind: createIntent.kind,
        title: t,
        description: desc.trim() || null,
        dueDate: dueDate || null,
        estimateMin: isMeeting ? null : estimate,
        clientId: isMeeting ? null : clientId,
        startTime: isMeeting ? startTime : null,
        endTime: isMeeting ? endTime : null,
        startsAt: isMeeting && dueDate ? localPartsToUtcIso(dueDate, startTime) : null,
        endsAt: isMeeting && dueDate ? localPartsToUtcIso(dueDate, endTime) : null,
        durationMin: isMeeting ? Number(durationMin) || DEFAULT_MEETING_DURATION_MIN : null,
        priority,
        projectIds,
        tagIds,
        customFieldValues,
        assigneeIds,
        subtaskTitles: subtasks,
        columnId: createIntent.columnId ?? undefined,
      });
      closeCreate();
      selectCard(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать");
    } finally {
      setSubmitting(false);
    }
  }

  if (!createIntent) return null;

  return (
    <div className="board-modal-backdrop" onClick={closeCreate} role="presentation">
      <div
        ref={panelRef}
        className="board-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="board-create-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            <p className="board-modal__column">{isMeeting ? "Новая встреча" : "Новая задача"}</p>
            <h2 id="board-create-title" className="board-modal__heading">
              {isMeeting ? "Создать встречу" : "Создать задачу"}
            </h2>
          </div>
          <div className="board-modal__head-actions">
            <button
              type="button"
              className="board-modal__close"
              onClick={closeCreate}
              aria-label="Закрыть"
            >
              ×
            </button>
          </div>
        </header>

        <form className="board-modal__body board-modal__details" onSubmit={(e) => void onSubmit(e)}>
          <label className="board-field">
            <span>Название</span>
            <input
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isMeeting ? "О чём встреча…" : "Что сделать…"}
              required
              autoComplete="off"
            />
          </label>

          <div className="board-meta-strip">
            <label className="board-field">
              <span>{isMeeting ? "Дата" : "Срок"}</span>
              <input
                type="date"
                className="input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required={isMeeting}
              />
            </label>
            {!isMeeting ? (
              <label className="board-field">
                <span>Оценка</span>
                <input
                  className="input"
                  value={estimateText}
                  onChange={(e) => setEstimateText(e.target.value)}
                  placeholder="3д, 2ч 30м, 45м"
                  aria-invalid={parsedEstimate === undefined}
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
            ) : null}
            {!isMeeting ? (
              <label className="board-field">
                <span>Приоритет</span>
                <Select
                  aria-label="Приоритет"
                  value={String(priority)}
                  onChange={(v) => setPriority(Number(v) as Priority)}
                  options={PRIORITY_LEVELS.map((p) => ({
                    value: String(p),
                    label: PRIORITIES[p].label,
                  }))}
                />
              </label>
            ) : null}
          </div>

          {isMeeting ? (
            <div className="board-meta-strip board-meta-strip--times">
              <label className="board-field">
                <span>Начало</span>
                <input
                  type="time"
                  className="input"
                  value={startTime}
                  onChange={(e) => applyStart(e.target.value)}
                  required
                />
              </label>
              <label className="board-field">
                <span>Конец</span>
                <input
                  type="time"
                  className="input"
                  value={endTime}
                  onChange={(e) => applyEnd(e.target.value)}
                  required
                />
              </label>
              <label className="board-field">
                <span>Длительность, мин</span>
                <input
                  type="number"
                  className="input"
                  min={15}
                  step={15}
                  value={durationMin}
                  onChange={(e) => applyDuration(e.target.value)}
                />
              </label>
            </div>
          ) : null}

          <label className="board-field">
            <span>Описание</span>
            <VoiceTextarea
              className="input"
              rows={3}
              value={desc}
              onChange={setDesc}
              placeholder={
                isMeeting ? "Тема, ссылка на созвон…" : "Зачем задача и что мешает…"
              }
            />
          </label>

          <div className="board-field">
            <span>{isMeeting ? "Участники" : "Ответственные"}</span>
            <div className="board-assignees">
              {assigneeIds.map((id) => {
                const u = board.users.find((x) => x.id === id);
                if (!u) return null;
                return (
                  <button
                    key={u.id}
                    type="button"
                    className="board-assignee"
                    onClick={() => setAssigneeIds((prev) => prev.filter((x) => x !== u.id))}
                    aria-label={`Убрать ${u.name}`}
                  >
                    <span className="board-avatar" style={{ background: u.avatarColor }}>
                      {initials(u.name)}
                    </span>
                    <span>{u.name}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                );
              })}
              {availableAssignees.length > 0 ? (
                <Select
                  className="board-assignee-select"
                  aria-label={isMeeting ? "Добавить участника" : "Добавить ответственного"}
                  value=""
                  placeholder="Добавить…"
                  clearAfterSelect
                  onChange={(id) => {
                    if (!id) return;
                    setAssigneeIds((prev) => [...prev, id]);
                  }}
                  options={availableAssignees.map((u) => ({ value: u.id, label: u.name }))}
                />
              ) : null}
            </div>
          </div>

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
                      onClick={() => setProjectIds((prev) => prev.filter((x) => x !== p.id))}
                      aria-label={`Убрать проект «${p.title}»`}
                    >
                      <span>{p.title}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  );
                })}
                {visibleProjects(board.projects).some((p) => !projectIds.includes(p.id)) ? (
                  <Select
                    className="board-assignee-select"
                    aria-label="Добавить проект"
                    value=""
                    placeholder={projectIds.length === 0 ? "Выбрать проект…" : "Добавить…"}
                    clearAfterSelect
                    onChange={(id) => {
                      if (!id) return;
                      setProjectIds((prev) => [...prev, id]);
                    }}
                    options={visibleProjects(board.projects)
                      .filter((p) => !projectIds.includes(p.id))
                      .map((p) => ({ value: p.id, label: p.title, color: p.color }))}
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {!isMeeting && submitTargets.length > 0 ? (
            <label className="board-field">
              <span>Отдел</span>
              <Select
                aria-label="Отдел"
                value={targetDept}
                onChange={setTargetDept}
                options={[
                  { value: "", label: "Мой отдел" },
                  ...submitTargets.map((d) => ({ value: d.key, label: `Подать в отдел: ${d.title}` })),
                ]}
              />
            </label>
          ) : null}

          {!isMeeting && clientOptions ? (
            <label className="board-field">
              <span>Клиент из базы</span>
              <ClientSelect options={clientOptions} value={clientId} onChange={setClientId} />
            </label>
          ) : null}

          <CardMetadataFields
            tags={board.tags}
            fields={board.customFields}
            tagIds={tagIds}
            values={customFieldValues}
            onTagsChange={setTagIds}
            onValueChange={(fieldId, value) =>
              setCustomFieldValues((prev) => ({ ...prev, [fieldId]: value }))
            }
          />

          <div className="board-field">
            <span>Чек-лист</span>
            <Select aria-label="Шаблон чек-листа" value="" placeholder="Добавить из шаблона" clearAfterSelect
              options={CHECKLIST_TEMPLATES.map((tpl) => ({ value: tpl.id, label: tpl.title,
                disabled: submitting || tpl.items.every((title) => subtasks.some((t) => t.trim().toLocaleLowerCase("ru-RU") === title.trim().toLocaleLowerCase("ru-RU"))),
              }))}
              onChange={(id) => {
                const tpl = CHECKLIST_TEMPLATES.find((t) => t.id === id);
                if (!tpl) return;
                setSubtasks((prev) => {
                  const seen = new Set(prev.map((t) => t.trim().toLocaleLowerCase("ru-RU")));
                  return [...prev, ...tpl.items.filter((title) => {
                    const key = title.trim().toLocaleLowerCase("ru-RU");
                    if (seen.has(key)) return false;
                    seen.add(key); return true;
                  })];
                });
              }} />
            {subtasks.length > 0 ? (
              <ChecklistEditor items={subtasks.map((title, index) => ({ id: String(index), title }))}
                disabled={submitting}
                onRename={(id, title) => setSubtasks((prev) => prev.map((t, index) => index === Number(id) ? title : t))}
                onDelete={(id) => setSubtasks((prev) => prev.filter((_, index) => index !== Number(id)))}
                onMove={(id, offset) => setSubtasks((prev) => {
                  const next = [...prev];
                  const index = Number(id);
                  [next[index], next[index + offset]] = [next[index + offset]!, next[index]!];
                  return next;
                })} />
            ) : null}
            <div className="board-inline-actions">
              <input
                className="input"
                value={subtaskInput}
                onChange={(e) => setSubtaskInput(e.target.value)}
                placeholder="Новая подзадача…"
                aria-label="Новая подзадача"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addDraftSubtask();
                  }
                }}
              />
              <button type="button" className="btn-ghost" onClick={addDraftSubtask}>
                Добавить
              </button>
            </div>
          </div>

          {error ? <p className="error">{error}</p> : null}

          <footer className="board-modal__foot board-modal__foot--create">
            <button type="button" className="btn-ghost" onClick={closeCreate} disabled={submitting}>
              Отмена
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || !title.trim()}
            >
              {submitting ? "Создание…" : isMeeting ? "Создать встречу" : "Создать задачу"}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
