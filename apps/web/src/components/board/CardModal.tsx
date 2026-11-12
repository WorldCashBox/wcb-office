"use client";

import { describeEstimate, formatEstimate, parseEstimate } from "@/lib/tasks/estimate";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useBoard } from "./BoardProvider";
import { CardComments } from "./CardComments";
import { CardMetadataFields } from "./CardMetadataFields";
import { VoiceTextarea } from "./VoiceTextarea";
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
type CardTab = "details" | "discussion";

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
  const [tab, setTab] = useState<CardTab>("details");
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
    setTab("details");
    if (isNew) {
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
    }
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

  function onTabKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setTab((prev) => (prev === "details" ? "discussion" : "details"));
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
        <header className="board-modal__head">
          <div className="board-modal__head-main">
            <p className="board-modal__column">
              {isMeeting ? "Встреча" : column.title}
            </p>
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
              <p className="board-modal__author">
                Автор: {card.author.name}, {formatCreated(card.author.createdAt)}
              </p>
            ) : null}
          </div>
          <div className="board-modal__head-actions">
            <span className="board-save" data-state={saveState} aria-live="polite">
              {saveState === "saving"
                ? "Сохранение…"
                : saveState === "saved"
                  ? "Сохранено"
                  : saveState === "error"
                    ? "Ошибка"
                    : ""}
            </span>
            <button
              type="button"
              className="board-modal__close"
              onClick={close}
              aria-label="Закрыть"
            >
              ×
            </button>
          </div>
        </header>

        <div
          className="board-modal__tabs"
          role="tablist"
          aria-label="Разделы карточки"
          onKeyDown={onTabKeyDown}
        >
          <button
            type="button"
            role="tab"
            id="board-tab-details"
            aria-selected={tab === "details"}
            aria-controls="board-panel-details"
            className={tab === "details" ? "is-active" : undefined}
            onClick={() => setTab("details")}
          >
            Детали
          </button>
          <button
            type="button"
            role="tab"
            id="board-tab-discussion"
            aria-selected={tab === "discussion"}
            aria-controls="board-panel-discussion"
            className={tab === "discussion" ? "is-active" : undefined}
            onClick={() => setTab("discussion")}
          >
            Обсуждение
          </button>
        </div>

        <div className="board-modal__body">
          {card.foreign ? (
            <p className="board-muted">
              Задачу ведёт «{card.foreign.departmentTitle}», сейчас: {card.foreign.statusTitle}. Здесь можно следить за ходом и писать в обсуждении.
            </p>
          ) : null}
          {tab === "discussion" ? (
            <div
              role="tabpanel"
              id="board-panel-discussion"
              aria-labelledby="board-tab-discussion"
            >
              <CardComments cardId={card.id} />
            </div>
          ) : (
            <div
              role="tabpanel"
              id="board-panel-details"
              aria-labelledby="board-tab-details"
              className="board-modal__details"
              {...(card.foreign ? ({ inert: "" } as Record<string, unknown>) : {})}
            >
              <div className="board-meta-strip">
                <label className="board-field">
                  <span>Стадия</span>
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
                </label>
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
                        void persist({
                          kind: "meeting",
                          meetingStatus,
                          ...meetingPatch(due, startTime, endTime),
                        });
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
                {isMeeting ? (
                  <label className="board-field">
                    <span>Статус</span>
                    <Select
                      aria-label="Статус встречи"
                      value={meetingStatus}
                      onChange={(v) => {
                        const s = v as MeetingStatus;
                        setMeetingStatus(s);
                        void persist({ meetingStatus: s });
                      }}
                      options={(Object.keys(MEETING_STATUS_LABEL) as MeetingStatus[]).map(
                        (s) => ({
                          value: s,
                          label: MEETING_STATUS_LABEL[s],
                        }),
                      )}
                    />
                  </label>
                ) : (
                  <label className="board-field">
                    <span>Приоритет</span>
                    <Select
                      aria-label="Приоритет"
                      value={String(priority)}
                      onChange={(v) => {
                        const p = Number(v) as Priority;
                        setPriority(p);
                        void persist({ priority: p });
                      }}
                      options={PRIORITY_LEVELS.map((p) => ({
                        value: String(p),
                        label: PRIORITIES[p].label,
                      }))}
                    />
                  </label>
                )}
                <label className="board-field">
                  <span>{isMeeting ? "Дата" : "Срок"}</span>
                  <input
                    type="date"
                    className="input"
                    value={dueDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDueDate(next);
                      if (isMeeting && next) {
                        void persist(meetingPatch(next, startTime, endTime));
                      } else {
                        void persist({ dueDate: next || null });
                      }
                    }}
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
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                      }}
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
                    />
                  </label>
                  <label className="board-field">
                    <span>Конец</span>
                    <input
                      type="time"
                      className="input"
                      value={endTime}
                      onChange={(e) => applyEnd(e.target.value)}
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
                  rows={4}
                  value={desc}
                  onChange={setDesc}
                  onBlur={() => {
                    const next = desc.trim() || null;
                    if (next !== (card.description ?? null)) {
                      void persist({ description: next });
                    }
                  }}
                  placeholder={
                    isMeeting
                      ? "Тема, ссылка на созвон, заметки…"
                      : "Зачем задача и что мешает…"
                  }
                />
              </label>

              <div className="board-field">
                <span>{isMeeting ? "Участники" : "Ответственные"}</span>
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
                      placeholder="Добавить…"
                      clearAfterSelect
                      onChange={async (id) => {
                        if (!id) return;
                        const ok = await addAssignee(card.id, id);
                        setAssigneeError(ok ? "" : "Не удалось добавить");
                      }}
                      options={availableAssignees.map((u) => ({
                        value: u.id,
                        label: u.name,
                      }))}
                    />
                  ) : null}
                </div>
                {assigneeError ? <p className="error">{assigneeError}</p> : null}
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
                        placeholder={projectIds.length === 0 ? "Выбрать проект…" : "Добавить…"}
                        clearAfterSelect
                        onChange={(id) => {
                          if (!id) return;
                          const next = [...projectIds, id];
                          setProjectIds(next);
                          void persist({ projectIds: next });
                        }}
                        options={visibleProjects(board.projects)
                          .filter((p) => !projectIds.includes(p.id))
                          .map((p) => ({
                            value: p.id,
                            label: p.title,
                            color: p.color,
                          }))}
                      />
                    ) : null}
                  </div>
                </div>
              ) : null}

              <CardMetadataFields
                tags={board.tags}
                fields={board.customFields}
                tagIds={tagIds}
                values={customFieldValues}
                onTagsChange={(ids) => {
                  setTagIds(ids);
                  void persist({ tagIds: ids });
                }}
                onValueChange={(fieldId, value) =>
                  setCustomFieldValues((prev) => ({ ...prev, [fieldId]: value }))
                }
                onValueCommit={(fieldId, value) => {
                  const next = { ...customFieldValues, [fieldId]: value };
                  setCustomFieldValues(next);
                  void persist({ customFieldValues: next });
                }}
              />

              <div className="board-field">
                <span>Подзадачи</span>
                <ul className="board-subtasks">
                  {card.subtasks.map((s) => (
                    <li key={s.id}>
                      <label className="board-check">
                        <input
                          type="checkbox"
                          checked={s.done}
                          onChange={(e) => void updateSubtask(s.id, { done: e.target.checked })}
                        />
                        <span className={s.done ? "is-done" : undefined}>{s.title}</span>
                      </label>
                      <button
                        type="button"
                        className="board-icon-btn"
                        aria-label="Удалить подзадачу"
                        onClick={() => void deleteSubtask(s.id)}
                      >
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
                    placeholder="Новая подзадача…"
                    aria-label="Новая подзадача"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const t = subtaskInput.trim();
                        if (!t) return;
                        void addSubtask(card.id, t).then(() => setSubtaskInput(""));
                      }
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
              </div>

              <div className="board-field">
                <span>Файлы</span>
                <ul className="board-files">
                  {card.attachments.map((a) => (
                    <li key={a.id}>
                      <a
                        href={`/api/tasks/attachments/${a.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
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
          )}
        </div>

        <footer className="board-modal__foot">
          {confirmDelete ? (
            <button
              type="button"
              className="btn btn-danger-solid"
              onClick={() => {
                void deleteCard(card.id);
                close();
              }}
            >
              {isMeeting ? "Удалить встречу?" : "Удалить задачу?"}
            </button>
          ) : (
            <button
              type="button"
              className="board-icon-btn is-danger board-modal__delete"
              onClick={() => setConfirmDelete(true)}
              aria-label={isMeeting ? "Удалить встречу" : "Удалить задачу"}
              title={isMeeting ? "Удалить встречу" : "Удалить задачу"}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7h12zM10 11v6M14 11v6"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
