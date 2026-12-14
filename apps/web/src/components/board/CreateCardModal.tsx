"use client";

import { describeEstimate, formatEstimate, parseEstimate } from "@/lib/tasks/estimate";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChecklistEditor } from "./ChecklistEditor";
import { ChecklistTemplates } from "./ChecklistTemplates";
import checklistStyles from "./ChecklistEditor.module.css";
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
import { TaskCatalogField } from "./TaskCatalogField";
import type { CatalogItem, CatalogSelection } from "@/lib/products";
import { api } from "@/lib/api";
import { INTERVALS, MAINTENANCE_DEPARTMENTS, maintenancePreparationDate, maintenanceToday } from "@/lib/maintenance";
import type { Equipment } from "@/lib/clients";
import { VoiceTextarea } from "./VoiceTextarea";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CreateCardModal() {
  const {
    board,
    filters,
    createIntent,
    taskScope,
    myBoardUserId,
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
  const [catalogSelection, setCatalogSelection] = useState<{ value: CatalogSelection; item: CatalogItem } | null>(null);
  const [repeat, setRepeat] = useState(false);
  const [interval, setInterval] = useState("1");
  const [prepareDays, setPrepareDays] = useState("0");
  const [equipmentId, setEquipmentId] = useState<string | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [eligibleIds, setEligibleIds] = useState<string[]>([]);
  const [eligibility, setEligibility] = useState<"loading"|"ready"|"error">("loading");
  const [eligibilityRetry, setEligibilityRetry] = useState(0);

  const [isMeeting, setIsMeeting] = useState(false);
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
  const [clientInOffice, setClientInOffice] = useState(false);
  const [engKind, setEngKind] = useState("repair");

  useEffect(() => {
    if (!createIntent) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    setTitle(createIntent.title ?? "");
    setIsMeeting(createIntent.kind === "meeting");
    setDesc("");
    setTargetDept("");
    setClientId(null);
    setEstimateText("");
    setDueDate(createIntent.dueDate ?? (createIntent.kind === "meeting" || taskScope === "today" ? toIsoDate(new Date()) : ""));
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
    const assigneeId = taskScope === "mine" ? myBoardUserId : filters.assigneeId;
    setAssigneeIds(assigneeId ? [assigneeId] : []);
    setSubtasks([]);
    setSubtaskInput("");
    setSubmitting(false);
    setError("");
    setClientInOffice(false);
    setEngKind("repair");
    const schedule=createIntent.schedule;
    setRepeat(!!schedule || !!createIntent.repeat);
    setInterval(String(schedule?.interval_months || 1));
    setPrepareDays(String(schedule?.prepare_days ?? 0));
    setEquipmentId(schedule?.equipment_id ?? null);
    setClientId(schedule?.client_id ?? createIntent.clientId ?? null);
    setCatalogSelection(null);
    if(schedule) {
      setTitle(schedule.title); setDesc(schedule.note); setDueDate(schedule.next_date);
      setTargetDept(schedule.department || "");
      setAssigneeIds([...new Set([...(schedule.responsible_id ? [schedule.responsible_id]:[]),...(schedule.task_options?.assigneeIds ?? [])])]);
      setSubtasks(schedule.checklist); setPriority((schedule.task_options?.priority ?? 3) as Priority);
      setEstimateText(schedule.task_options?.estimateMin != null ? String(schedule.task_options.estimateMin) : "");
      setProjectIds(schedule.task_options?.projectIds ?? []); setTagIds(schedule.task_options?.tagIds ?? []);
      setCustomFieldValues(schedule.task_options?.customFieldValues ?? {});
    } else if(createIntent.repeat) setDueDate(createIntent.dueDate || maintenanceToday());

    return () => {
      document.body.style.overflow = prev;
    };
  }, [createIntent, filters.assigneeId, filters.projectId, taskScope, myBoardUserId]);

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
    () => board.users.filter((u) => !assigneeIds.includes(u.id) && (!repeat || eligibleIds.includes(u.id))),
    [board.users, assigneeIds, repeat, eligibleIds],
  );
  const repeatDepartment = targetDept || (access?.current !== "all" ? access?.current : "");
  const effectiveDept = targetDept || (access?.current !== "all" ? access?.current || "" : "");
  const isEngineeringTask = !isMeeting && !repeat && effectiveDept === "engineering";

  async function openEngineeringJob(cardId: string, title: string, description: string) {
    await api("/api/v1/engineering/jobs", {
      method: "POST",
      body: JSON.stringify({
        card_id: cardId,
        title,
        kind: engKind,
        description,
        client_in_office: clientInOffice,
        amount: 0,
      }),
    });
  }
  useEffect(() => {
    if(!createIntent || !repeat || !repeatDepartment) return;
    let alive=true; setEligibility("loading");
    api<{id:string}[]>(`/api/v1/task-schedules/responsibles?department=${repeatDepartment}`)
      .then(users=>{if(alive){const ids=users.filter(u=>board.users.some(member=>member.id===u.id)).map(u=>u.id);setEligibleIds(ids);setAssigneeIds(old=>old.filter(id=>ids.includes(id)));setEligibility("ready");}})
      .catch(()=>{if(alive)setEligibility("error");});
    return ()=>{alive=false;};
  },[repeat,repeatDepartment,!!createIntent,eligibilityRetry,board.users]);
  useEffect(()=>{
    let alive=true;
    setEquipment([]);
    if(clientId) api<Equipment[]>(`/api/v1/clients/${clientId}/equipment`,{skipAuthRedirect:true}).then(rows=>{if(alive)setEquipment(rows);}).catch(()=>{});
    return ()=>{alive=false;};
  },[clientId]);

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
    const engineeringTask = !isMeeting && !repeat && (isEngineeringTask || targetDept === "engineering");
    if (engineeringTask && desc.trim().length < 3) {
      setError("Напишите описание для инженеров. После создания задача попадёт в пул.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      if(repeat && !isMeeting) {
        if(access?.current !== "all" && repeatDepartment !== access?.current && (projectIds.length || tagIds.length || Object.keys(customFieldValues).length)) {
          setError("Проекты, метки и поля относятся к вашему отделу. Уберите их или выберите свой отдел."); return;
        }
        if(!dueDate || !assigneeIds.length || !repeatDepartment || eligibility !== "ready") {
          setError("Укажите срок, отдел и хотя бы одного ответственного."); return;
        }
        const schedule=createIntent.schedule;
        const saved=await api<{id:string}>(`/api/v1/task-schedules${schedule ? `/${schedule.id}` : ""}`,{method:schedule ? "PUT":"POST",body:JSON.stringify({
          client_id:clientId,equipment_id:equipmentId,title:t,note:desc.trim(),next_date:dueDate,
          interval_months:Number(interval),prepare_days:Number(prepareDays),responsible_id:assigneeIds[0],
          department:repeatDepartment,auto_tasks:true,checklist:subtasks,
          task_options:{priority,estimateMin:estimate,assigneeIds,projectIds,tagIds,customFieldValues},
          ...(schedule ? {version:schedule.version,status:schedule.status}:{}),
        })});
        window.dispatchEvent(new Event("tasks:schedules-changed"));
        closeCreate();
        window.location.assign(`/tasks?view=recurring&schedule=${saved.id}`);
        return;
      }
      const target = !isMeeting ? submitTargets.find((d) => d.key === targetDept) : undefined;
      if (target) {
        const submittedId = await submitToDepartment({
          department: target.key,
          departmentTitle: target.title,
          subtaskTitles: subtasks,
          title: t,
          description: desc.trim() || null,
          dueDate: dueDate || null,
          estimateMin: estimate,
          clientId,
          catalogItem: catalogSelection?.value,
          priority,
        });
        if (target.key === "engineering" && submittedId) {
          const eq = equipment.find((item) => item.id === equipmentId);
          const eqLine = eq ? `Оборудование: ${eq.name}${eq.serial_number ? ` · ${eq.serial_number}` : ""}` : "";
          await openEngineeringJob(submittedId, t, [eqLine, desc.trim()].filter(Boolean).join("\n"));
        }
        closeCreate();
        return;
      }
      const id = await createCard({
        kind: isMeeting ? "meeting" : "task",
        title: t,
        description: desc.trim() || null,
        dueDate: dueDate || null,
        estimateMin: isMeeting ? null : estimate,
        clientId: isMeeting ? null : clientId,
        catalogItem: isMeeting ? undefined : catalogSelection?.value,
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
      if (isEngineeringTask) {
        const eq = equipment.find((item) => item.id === equipmentId);
        const eqLine = eq ? `Оборудование: ${eq.name}${eq.serial_number ? ` · ${eq.serial_number}` : ""}` : "";
        await openEngineeringJob(id, t, [eqLine, desc.trim()].filter(Boolean).join("\n"));
      }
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
    <div className="board-modal-backdrop" role="presentation">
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
            <h2 id="board-create-title" className="board-modal__heading">
              {createIntent.schedule ? "Изменить повторение" : isMeeting ? "Создать встречу" : repeat ? "Повторяющаяся задача":"Создать задачу"}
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
          {!repeat && <div className="board-view-tabs" role="group" aria-label="Тип карточки">
            {(["Задача", "Встреча"] as const).map((label) => (
              <button key={label} type="button" aria-pressed={isMeeting === (label === "Встреча")}
                className={isMeeting === (label === "Встреча") ? "is-active" : undefined} disabled={submitting}
                onClick={() => {
                  setIsMeeting(label === "Встреча");
                  if (label === "Встреча" && !dueDate) setDueDate(toIsoDate(new Date()));
                  setError("");
                }}>{label}</button>
            ))}
          </div>}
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
            <span>{isMeeting ? "Участники" : repeat ? "Ответственные (обязательно)" : "Ответственные"}</span>
            {repeat ? <small role="status" className="board-muted">{!repeatDepartment ? "Выберите отдел." : eligibility === "loading" ? "Проверяем доступ к отделу…" : eligibility === "error" ? "Не удалось проверить исполнителей." : !eligibleIds.length ? "В отделе нет доступных исполнителей." : !assigneeIds.length ? "Выберите ответственного." : ""}</small> : null}
            {repeat && eligibility === "error" ? <button type="button" className="btn-ghost" onClick={()=>setEligibilityRetry(n=>n+1)}>Повторить проверку</button> : null}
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

          {!isMeeting && (submitTargets.length > 0 || repeat) ? (
            <label className="board-field">
              <span>Отдел</span>
              <Select
                aria-label="Отдел"
                value={targetDept || (access?.current !== "all" ? access?.current || "":"")}
                onChange={setTargetDept}
                options={[
                  ...(!repeat ? [{ value: access?.current !== "all" ? access?.current || "":"", label: access?.current === "all" ? "Выберите отдел" : "Мой отдел" }] : []),
                  ...(repeat ? MAINTENANCE_DEPARTMENTS.map(d=>({value:d.value,label:d.label})) : submitTargets.map((d) => ({ value: d.key, label: `Подать в отдел: ${d.title}` }))),
                ]}
              />
            </label>
          ) : null}

          {isEngineeringTask || targetDept === "engineering" ? (
            <div className="board-field">
              <span>Инженерная задача</span>
              <label className="board-field">
                <span>Вид работ</span>
                <Select
                  aria-label="Вид работ"
                  value={engKind}
                  onChange={setEngKind}
                  options={[
                    { value: "diagnostics", label: "Диагностика" },
                    { value: "repair", label: "Ремонт" },
                    { value: "registration", label: "Регистрация" },
                    { value: "reregistration", label: "Перерегистрация" },
                  ]}
                />
              </label>
              <label className="clients-check">
                <input
                  type="checkbox"
                  checked={clientInOffice}
                  onChange={(e) => setClientInOffice(e.target.checked)}
                />
                Клиент в офисе
              </label>
              <p className="board-muted">После создания задача попадёт в пул инженерного отдела.</p>
            </div>
          ) : null}

          {!isMeeting && clientOptions ? (
            <label className="board-field">
              <span>Клиент из базы</span>
              {createIntent.schedule ? <span>{createIntent.schedule.client_name || "Без клиента"}</span> : <ClientSelect options={clientOptions} value={clientId} onChange={(id) => {
                setClientId(id);
                setEquipmentId(null);
                setCatalogSelection((current) => current?.item.equipmentId ? null : current);
              }} />}
            </label>
          ) : null}

          {!isMeeting && !repeat && (isEngineeringTask || targetDept === "engineering") && equipment.length ? (
            <label className="board-field">
              <span>Оборудование на диагностику</span>
              <Select
                aria-label="Оборудование на диагностику"
                value={equipmentId || "none"}
                options={[{ value: "none", label: "Без оборудования" }, ...equipment.filter((item) => item.status !== "decommissioned").map((item) => ({ value: item.id, label: item.serial_number ? `${item.name} · ${item.serial_number}` : item.name }))]}
                onChange={(id) => setEquipmentId(id === "none" ? null : id)}
              />
            </label>
          ) : null}

          {!isMeeting && !repeat ? (
            <TaskCatalogField clientId={clientId} item={catalogSelection?.item ?? null} onChange={(value, label) => {
              setCatalogSelection(value ? { value, item: {
                productId: "productId" in value ? value.productId : null,
                equipmentId: "equipmentId" in value ? value.equipmentId : null,
                label,
              } } : null);
            }} />
          ) : null}
          {!isMeeting ? <div className="recurrence-fields">
            <label className="clients-check"><input type="checkbox" checked={repeat} disabled={!!createIntent.schedule} onChange={e=>{setRepeat(e.target.checked);if(e.target.checked && !dueDate)setDueDate(maintenanceToday());}} />Повторять задачу</label>
            {repeat ? <div className="recurrence-grid">
              <label className="board-field"><span>Повторение</span><Select aria-label="Повторение" value={interval} options={INTERVALS.filter(i=>i.value!=="0")} onChange={setInterval} /></label>
              <label className="board-field"><span>Создать за</span><input className="input" type="number" min={0} max={90} required value={prepareDays} onChange={e=>setPrepareDays(e.target.value)} /><small className="board-muted">Дней до срока. Дата создания: {maintenancePreparationDate(dueDate,Number(prepareDays))}</small></label>
              {equipment.length ? <label className="board-field"><span>Оборудование</span><Select aria-label="Оборудование" value={equipmentId || "none"} options={[{value:"none",label:"Без оборудования"},...equipment.filter(e=>e.status!=="decommissioned").map(e=>({value:e.id,label:e.name}))]} onChange={id=>setEquipmentId(id==="none" ? null:id)} /></label> : null}
            </div> : null}
          </div> : null}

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

          <div className={`board-field ${checklistStyles.section}`}>
            <strong>Чек-лист</strong>
            {!repeat ? <p className={checklistStyles.hint}>Выберите шаблон или добавьте свои пункты. Текст и порядок можно изменить.</p> : null}
            <ChecklistTemplates titles={subtasks} disabled={submitting} onApply={(titles) => {
              setSubtasks((prev) => [...prev, ...titles]);
              return titles.length;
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
              disabled={submitting || !title.trim() || (repeat && (!dueDate || !repeatDepartment || !assigneeIds.length || eligibility!=="ready"))}
            >
              {submitting ? "Сохранение…" : createIntent.schedule ? "Сохранить повторение" : repeat ? "Создать повторение" : isMeeting ? "Создать встречу" : "Создать задачу"}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
