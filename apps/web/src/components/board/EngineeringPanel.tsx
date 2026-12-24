"use client";

import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { tasksFetch } from "@/lib/tasks/api";
import { useBoard } from "./BoardProvider";
import styles from "./EngineeringPanel.module.css";

type ChecklistItem = {
  id: string;
  text: string;
  done: boolean;
  doneAt?: string;
  doneBy?: string;
};

type Job = {
  id: string;
  shortId?: string;
  cardId: string;
  dealLeadId?: string;
  title: string;
  kind: string;
  kindLabel: string;
  clientInOffice: boolean;
  status: string;
  assigneeId?: string | null;
  assigneeName: string;
  startsAt: string | null;
  endsAt: string | null;
  waitingComment: string;
  checklist: ChecklistItem[];
  checklistDone?: number;
  checklistTotal?: number;
  amount: number;
  kpi: number;
  recommendations: string;
  sabyId?: string | null;
  sabyInn?: string;
  sabyTitle?: string;
  deliveryNote?: string;
  parentJobId?: string | null;
  priority?: string;
  objectName?: string;
  address?: string;
  clientName?: string;
  description?: string;
  skipInvoice?: boolean;
  sourceAt?: string | null;
  createdAt?: string | null;
  sourceLabel?: string;
  commentsCount?: number;
  childrenCount?: number;
  specCount?: number;
};

type SkillRow = { userId: string; skill: string; accredited: boolean };

type ClientChannel = {
  conversationId: string;
  label: string;
  kind: string;
  preview: string;
};

type Comment = {
  id: string;
  userId: string;
  userName: string;
  body: string;
  createdAt: string | null;
};

type SpecLine = {
  id: string;
  name: string;
  unit: string;
  qty: number;
  note: string;
};

type DocFile = {
  id: string;
  link_id: string;
  original_name: string;
  size: number;
};

type State = {
  canManage: boolean;
  mySkills: string[];
  fns: { ok: boolean; detail: string };
  jobs: Job[];
  prompts: Job[];
  stats: { name: string; active: number; waiting: number; done: number; kpi: number }[];
  skills: SkillRow[];
  checklists: { id: string; title: string; kind: string; clientInOffice: boolean | null; items: string[] }[];
};

type TabId = "comments" | "nested" | "spec" | "docs";
type ViewMode = "list" | "detail" | "settings";

const KINDS = [
  ["diagnostics", "Диагностика"],
  ["repair", "Ремонт"],
  ["registration", "Регистрация"],
  ["reregistration", "Перерегистрация"],
] as const;

const STATUS: Record<string, string> = {
  pool: "Пул",
  active: "В работе",
  waiting: "Ожидание",
  done: "Готово",
};

const PRIORITY: Record<string, string> = {
  low: "Низкий",
  normal: "Обычный",
  high: "Высокий",
};

const CLAR_MARKER = "Уточнения от клиента:";

function parseKvLines(block: string) {
  const rows: { label: string; value: string }[] = [];
  for (const line of block.split("\n")) {
    const m = /^([^:]+):\s*(.+)$/.exec(line.trim());
    if (m) rows.push({ label: m[1].trim(), value: m[2].trim() });
  }
  return rows;
}

function parseJobDescription(raw: string | undefined, job: Job) {
  const text = (raw || "").trim();
  const legacyClient: { label: string; value: string }[] = [];
  const clarifications: { q: string; a: string }[] = [];
  let note = "";
  if (!text) {
    return { legacyClient, clarifications, note };
  }

  const hasStructured = Boolean(job.clientName || job.address || job.objectName || job.sabyInn);
  const clarIdx = text.indexOf(CLAR_MARKER);
  let head = clarIdx >= 0 ? text.slice(0, clarIdx).trim() : hasStructured ? "" : text;
  let tail = clarIdx >= 0 ? text.slice(clarIdx + CLAR_MARKER.length).trim() : "";

  const sep = tail.indexOf("\n\n---\n\n");
  if (sep >= 0) {
    note = tail.slice(sep + 7).trim();
    tail = tail.slice(0, sep).trim();
  }

  if (!hasStructured && head) {
    legacyClient.push(...parseKvLines(head));
  }

  for (const row of parseKvLines(tail)) {
    clarifications.push({ q: row.label, a: row.value });
  }

  if (hasStructured && clarIdx < 0 && text) {
    const clarifyLabels = new Set([
      "касса включается?",
      "можно удаленно подключиться?",
      "модель кассы",
      "можно ли привезти в офис",
    ]);
    const noteLabels = new Set(["руководитель", "тел.", "тел", "комментарий"]);
    for (const row of parseKvLines(text)) {
      const label = row.label.toLowerCase();
      if (clarifyLabels.has(label)) {
        clarifications.push({ q: row.label, a: row.value });
      } else if (noteLabels.has(label) || label.startsWith("тел")) {
        note = note ? `${note}\n${row.label}: ${row.value}` : `${row.label}: ${row.value}`;
      }
    }
  }

  if (!clarIdx && !hasStructured && legacyClient.length) {
    const clarifyLabels = new Set([
      "касса включается?",
      "можно удаленно подключиться?",
      "модель кассы",
      "можно ли привезти в офис",
    ]);
    const splitAt = legacyClient.findIndex((r) => clarifyLabels.has(r.label.toLowerCase()));
    if (splitAt > 0) {
      clarifications.push(
        ...legacyClient.splice(splitAt).map((r) => ({ q: r.label, a: r.value })),
      );
    }
  }

  if (!note && !clarIdx && tail && !parseKvLines(tail).length) {
    note = tail;
  }

  return { legacyClient, clarifications, note };
}

function JobDescriptionSections({ job }: { job: Job }) {
  const parsed = useMemo(() => parseJobDescription(job.description, job), [job]);
  const showMeta = Boolean(job.clientName || job.sabyInn || job.address || job.objectName);

  return (
  <div className={styles.descSections}>
    {showMeta ? (
      <dl className={styles.metaGrid}>
        {job.clientName ? (
          <>
            <dt>Клиент</dt>
            <dd>{job.clientName}</dd>
          </>
        ) : null}
        {job.sabyInn ? (
          <>
            <dt>ИНН</dt>
            <dd>{job.sabyInn}</dd>
          </>
        ) : null}
        {job.address ? (
          <>
            <dt>Адрес</dt>
            <dd>{job.address}</dd>
          </>
        ) : null}
        {job.objectName ? (
          <>
            <dt>Оборудование</dt>
            <dd>{job.objectName}</dd>
          </>
        ) : null}
      </dl>
    ) : parsed.legacyClient.length ? (
      <dl className={styles.metaGrid}>
        {parsed.legacyClient.map((row) => (
          <Fragment key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </Fragment>
        ))}
      </dl>
    ) : null}

    {parsed.clarifications.length ? (
      <section className={styles.subBlock}>
        <h4 className={styles.subHead}>Уточнения от клиента</h4>
        <dl className={styles.metaGrid}>
          {parsed.clarifications.map((row) => (
            <Fragment key={row.q}>
              <dt>{row.q}</dt>
              <dd>{row.a}</dd>
            </Fragment>
          ))}
        </dl>
      </section>
    ) : null}

    {parsed.note ? (
      <section className={styles.subBlock}>
        <h4 className={styles.subHead}>Комментарий</h4>
        <p className={styles.pre}>{parsed.note}</p>
      </section>
    ) : null}

    {!showMeta &&
    !parsed.legacyClient.length &&
    !parsed.clarifications.length &&
    !parsed.note &&
    job.description ? (
      <p className={styles.pre}>{job.description}</p>
    ) : null}
  </div>
  );
}

function when(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dayWhen(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function jobDate(row: { sourceAt?: string | null; createdAt?: string | null }) {
  return row.sourceAt || row.createdAt || null;
}

function fail(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function durationMinutes(kind: string, clientInOffice: boolean) {
  return kind === "diagnostics" && clientInOffice ? 15 : 60;
}

function slotIso(dateIso: string, hhmm: string) {
  return new Date(`${dateIso}T${hhmm}:00`).toISOString();
}

function buildSlots(dateIso: string) {
  const slots: { label: string; iso: string }[] = [];
  for (let hour = 8; hour <= 19; hour += 1) {
    for (const minute of [0, 30] as const) {
      if (hour === 19 && minute === 30) continue;
      const label = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      slots.push({ label, iso: slotIso(dateIso, label) });
    }
  }
  return slots;
}

function ceilHalfHourMs(ms: number) {
  const step = 30 * 60 * 1000;
  return Math.ceil(ms / step) * step;
}

function money(value: number) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value || 0);
}

function remainLabel(endsAt: string | null) {
  if (!endsAt) return "";
  const ms = new Date(endsAt).getTime() - Date.now();
  if (Number.isNaN(ms)) return "";
  const late = ms < 0;
  const abs = Math.abs(ms);
  const min = Math.floor(abs / 60000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const text = h > 0 ? `${h} ч ${m} мин` : `${m} мин`;
  return late ? `просрочено на ${text}` : `осталось ${text}`;
}

function normalizeChecklist(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, index) => {
    if (typeof item === "string") {
      return { id: `legacy-${index}`, text: item, done: false };
    }
    const row = item as ChecklistItem;
    return {
      id: row.id || `legacy-${index}`,
      text: row.text || "",
      done: Boolean(row.done),
      doneAt: row.doneAt,
      doneBy: row.doneBy,
    };
  }).filter((item) => item.text);
}

function statusClass(status: string) {
  if (status === "active") return styles.badgeActive;
  if (status === "waiting") return styles.badgeWaiting;
  if (status === "done") return styles.badgeDone;
  return styles.badgePool;
}

/** Цветная полоска слева у строки списка (как в Okdesk). */
function rowAccentClass(row: { status: string; priority?: string; endsAt?: string | null }) {
  if (row.priority === "high") return styles.rowToneHot;
  if (row.status === "waiting") return styles.rowToneWait;
  if (row.status === "active") {
    if (row.endsAt && new Date(row.endsAt).getTime() < Date.now()) return styles.rowToneHot;
    return styles.rowToneActive;
  }
  if (row.status === "done") return styles.rowToneDone;
  return styles.rowTonePool;
}

function clientDotClass(row: { clientName?: string; skipInvoice?: boolean; sabyInn?: string }) {
  if (!row.clientName && !row.sabyInn) return styles.clientDotMuted;
  if (row.skipInvoice) return styles.clientDotOk;
  return styles.clientDotBase;
}

async function syncCardSchedule(cardId: string, startsAt: string, endsAt: string) {
  if (!cardId || cardId.startsWith("eng-")) return;
  const dueDate = startsAt.slice(0, 10);
  try {
    await tasksFetch(`cards/${cardId}`, {
      method: "PATCH",
      body: JSON.stringify({
        startsAt,
        endsAt,
        dueDate,
        workBlock: { startsAt, endsAt },
      }),
    });
  } catch {
    // Синтетический card_id — карточки на доске нет.
  }
}

function SlotGrid({
  day,
  onDay,
  duration,
  durationHint,
  slots,
  selected,
  onSelect,
  busyStarts,
}: {
  day: string;
  onDay: (value: string) => void;
  duration: number;
  durationHint: string;
  slots: { label: string; iso: string }[];
  selected: string;
  onSelect: (iso: string) => void;
  busyStarts: Set<number>;
}) {
  return (
    <div className={styles.slotBox}>
      <div className={styles.grid}>
        <label className={styles.field}>
          <span>День</span>
          <input type="date" value={day} onChange={(e) => onDay(e.target.value || todayIso())} />
        </label>
        <div className={styles.field}>
          <span>Длительность</span>
          <strong className={styles.duration}>{duration} мин{durationHint}</strong>
        </div>
      </div>
      <div className={styles.slots} role="group" aria-label="Слоты времени">
        {slots.map((slot) => {
          const busy = busyStarts.has(ceilHalfHourMs(new Date(slot.iso).getTime()));
          const on = selected === slot.iso;
          return (
            <button
              key={slot.label}
              type="button"
              className={`${styles.slot}${on ? ` ${styles.slotOn}` : ""}${busy ? ` ${styles.slotBusy}` : ""}`}
              aria-pressed={on}
              onClick={() => onSelect(slot.iso)}
            >
              {slot.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function dealHref(job: { cardId?: string; dealLeadId?: string }) {
  const leadId = (job.dealLeadId || "").trim() || crmLeadFromCard(job.cardId || "");
  return leadId ? `/desk/crm/pipeline?lead=${encodeURIComponent(leadId)}` : "";
}

function crmLeadFromCard(cardId: string) {
  if (!cardId.startsWith("crm-")) return "";
  const rest = cardId.slice(4);
  const cut = rest.lastIndexOf("-");
  return (cut > 0 ? rest.slice(0, cut) : rest).trim();
}

function boardCardId(cardId: string) {
  const id = (cardId || "").trim();
  if (!id || id.startsWith("eng-") || id.startsWith("crm-") || id.startsWith("saby-")) return "";
  return id;
}

export function EngineeringPanel({ readOnly = false }: { readOnly?: boolean }) {
  const { board, deleteCard } = useBoard();
  const deepJob = useSearchParams().get("job");
  const openedDeep = useRef("");
  const [data, setData] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<ViewMode>("list");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("comments");
  const [sideTab, setSideTab] = useState<"fields" | "time" | "link">("fields");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [creating, setCreating] = useState(false);

  const [kind, setKind] = useState("repair");
  const [inOffice, setInOffice] = useState(false);
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientInn, setClientInn] = useState("");
  const [clientLookupHint, setClientLookupHint] = useState("");
  const [clientLookupBusy, setClientLookupBusy] = useState(false);
  const [jobDescription, setJobDescription] = useState("");
  const [lookupBranches, setLookupBranches] = useState<
    { id: string; name: string; address: string; phone: string }[]
  >([]);
  const [branchId, setBranchId] = useState("");
  const [lookupEquipment, setLookupEquipment] = useState<
    { id: string; name: string; model: string; serial: string; branchId?: string }[]
  >([]);
  const [branchEquipmentLabel, setBranchEquipmentLabel] = useState("");
  const [objectName, setObjectName] = useState("");
  const [address, setAddress] = useState("");
  const [skipInvoice, setSkipInvoice] = useState(false);
  const [priority, setPriority] = useState("normal");
  const innLookupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const innLookupSeq = useRef(0);
  const [checkItem, setCheckItem] = useState("");
  const [comment, setComment] = useState("");
  const [doneComment, setDoneComment] = useState("");
  const [recommendations, setRecommendations] = useState("");
  const [closing, setClosing] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState("");
  const [pickingTemplate, setPickingTemplate] = useState(false);
  const [waitComment, setWaitComment] = useState("");
  const [childTitle, setChildTitle] = useState("");
  const [childKind, setChildKind] = useState("repair");
  const [specName, setSpecName] = useState("");
  const [specQty, setSpecQty] = useState("1");
  const [specUnit, setSpecUnit] = useState("шт");
  const [skillUser, setSkillUser] = useState("");
  const [skillSet, setSkillSet] = useState<string[]>(["repair"]);
  const [skillAccredited, setSkillAccredited] = useState<Record<string, boolean>>({ repair: true });
  const [listTitle, setListTitle] = useState("");
  const [listItems, setListItems] = useState("");
  const [prompt, setPrompt] = useState<Job | null>(null);
  const [slotDay, setSlotDay] = useState(todayIso);
  const [slotIsoValue, setSlotIsoValue] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [channels, setChannels] = useState<ClientChannel[]>([]);
  const [channelsHint, setChannelsHint] = useState("");
  const [sendingChannel, setSendingChannel] = useState("");
  const [comments, setComments] = useState<Comment[]>([]);
  const [children, setChildren] = useState<Job[]>([]);
  const [specLines, setSpecLines] = useState<SpecLine[]>([]);
  const [docs, setDocs] = useState<DocFile[]>([]);
  const [docsBusy, setDocsBusy] = useState(false);

  async function load() {
    const next = await api<State>("/api/v1/engineering/state");
    next.jobs = next.jobs.map((job) => ({ ...job, checklist: normalizeChecklist(job.checklist) }));
    next.prompts = next.prompts.map((job) => ({ ...job, checklist: normalizeChecklist(job.checklist) }));
    setData(next);
    setPrompt((current) => current ?? next.prompts[0] ?? null);
  }

  async function loadDetail(jobId: string) {
    const [detail, commentRes, childRes, specRes, files] = await Promise.all([
      api<Job>(`/api/v1/engineering/jobs/${jobId}`),
      api<{ comments: Comment[] }>(`/api/v1/engineering/jobs/${jobId}/comments`),
      api<{ children: Job[] }>(`/api/v1/engineering/jobs/${jobId}/children`),
      api<{ lines: SpecLine[] }>(`/api/v1/engineering/jobs/${jobId}/spec`),
      api<DocFile[]>(`/api/v1/files?entity_type=engineering_job&entity_id=${encodeURIComponent(jobId)}`).catch(() => [] as DocFile[]),
    ]);
    detail.checklist = normalizeChecklist(detail.checklist);
    setChannels(Array.isArray((detail as Job & { channels?: ClientChannel[] }).channels)
      ? ((detail as Job & { channels?: ClientChannel[] }).channels || [])
      : []);
    setChannelsHint("");
    setComments(commentRes.comments || []);
    setChildren((childRes.children || []).map((row) => ({ ...row, checklist: normalizeChecklist(row.checklist) })));
    setSpecLines(specRes.lines || []);
    setDocs(files || []);
    setAmount(detail.amount ? String(detail.amount) : "");
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        jobs: prev.jobs.map((row) => (row.id === detail.id ? { ...row, ...detail } : row)),
      };
    });
  }

  useEffect(() => {
    load().catch((e) => setError(fail(e)));
    if (readOnly) return;
    api<{ ok: boolean; detail: string }>("/api/v1/engineering/fns/refresh", { method: "POST" })
      .then(() => load())
      .catch(() => undefined);
  }, [readOnly]);

  useEffect(() => {
    const reload = () => {
      load().catch((e) => setError(fail(e)));
    };
    window.addEventListener("engineering:jobs-changed", reload);
    return () => window.removeEventListener("engineering:jobs-changed", reload);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!skillUser || !data) return;
    const rows = data.skills.filter((row) => row.userId === skillUser);
    setSkillSet(rows.map((row) => row.skill));
    const next: Record<string, boolean> = {};
    for (const row of rows) next[row.skill] = row.accredited;
    setSkillAccredited(next);
  }, [skillUser, data]);

  useEffect(() => {
    if (!selectedId || view !== "detail") return;
    let cancelled = false;
    loadDetail(selectedId)
      .catch((err) => {
        if (!cancelled) setError(fail(err));
      });
    return () => { cancelled = true; };
  }, [selectedId, view]);

  useEffect(() => {
    if (!deepJob || openedDeep.current === deepJob) return;
    if (!data?.jobs.some((row) => row.id === deepJob)) return;
    openedDeep.current = deepJob;
    setSelectedId(deepJob);
    setView("detail");
    setTab("comments");
  }, [deepJob, data]);

  const job = data?.jobs.find((item) => item.id === selectedId) ?? null;
  const fnsOk = Boolean(data?.fns.ok);
  const duration = durationMinutes(job?.kind || kind, job ? job.clientInOffice : inOffice);
  const slots = useMemo(() => buildSlots(slotDay), [slotDay]);
  const busyStarts = useMemo(() => {
    const owner = job?.assigneeId;
    if (!owner || !data) return new Set<number>();
    const taken = new Set<number>();
    for (const item of data.jobs) {
      if (item.id === job?.id) continue;
      if (item.assigneeId !== owner || !item.startsAt) continue;
      if (item.status !== "active" && item.status !== "waiting") continue;
      taken.add(ceilHalfHourMs(new Date(item.startsAt).getTime()));
    }
    return taken;
  }, [data, job]);

  const filtered = useMemo(() => {
    const rows = data?.jobs || [];
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => (statusFilter === "all" ? true : row.status === statusFilter))
      .filter((row) => {
        if (!q) return true;
        const hay = [
          row.shortId || row.id.slice(0, 8),
          row.title,
          row.clientName,
          row.objectName,
          row.assigneeName,
          row.kindLabel,
          row.sabyTitle,
        ].join(" ").toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => {
        const left = jobDate(a) ? new Date(jobDate(a) as string).getTime() : 0;
        const right = jobDate(b) ? new Date(jobDate(b) as string).getTime() : 0;
        return right - left;
      });
  }, [data?.jobs, query, statusFilter]);

  function formatEquipmentList(items: { name: string; model: string; serial: string }[]) {
    return items
      .map((item) => [item.name, item.model, item.serial].filter(Boolean).join(" · "))
      .filter(Boolean)
      .join("; ");
  }

  function applyBranchSelection(nextId: string, branches = lookupBranches, equipment = lookupEquipment) {
    setBranchId(nextId);
    const br = branches.find((b) => b.id === nextId);
    if (br) {
      setObjectName(br.name);
      if (br.address) setAddress(br.address);
    }
    const onBranch = nextId ? equipment.filter((item) => (item.branchId || "") === nextId) : [];
    setBranchEquipmentLabel(formatEquipmentList(onBranch));
  }

  const templateChoices = useMemo(() => {
    const rows = data?.checklists || [];
    if (!job) return rows;
    const forKind = rows.filter((row) => row.kind === job.kind);
    const rest = rows.filter((row) => row.kind !== job.kind);
    return [...forKind, ...rest];
  }, [data?.checklists, job]);

  async function run(path: string, body?: unknown) {
    setError("");
    const result = await api<{ cardId?: string; startsAt?: string | null; endsAt?: string | null }>(path, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    });
    if (result?.cardId && result.startsAt && result.endsAt) {
      await syncCardSchedule(result.cardId, result.startsAt, result.endsAt);
    }
    await load();
    if (selectedId) await loadDetail(selectedId);
  }

  async function lookupClientByInn(raw: string) {
    const digits = raw.replace(/\D/g, "");
    if (digits.length !== 10 && digits.length !== 12) return;
    const seq = ++innLookupSeq.current;
    setClientLookupBusy(true);
    setClientLookupHint("Ищем контрагента…");
    try {
      const res = await api<{
        found: boolean;
        name?: string;
        address?: string;
        objectName?: string;
        onContract?: boolean;
        kindLabel?: string;
        inn?: string;
        error?: string;
        branches?: { id: string; name: string; address: string; phone: string }[];
        equipment?: { id: string; name: string; model: string; serial: string; branchId?: string }[];
      }>(`/api/v1/engineering/client-lookup?inn=${encodeURIComponent(digits)}`);
      if (seq !== innLookupSeq.current) return;
      if (!res.found) {
        setClientLookupHint(res.error || res.kindLabel || "Контрагент не найден");
        setClientInn(digits);
        setLookupBranches([]);
        setBranchId("");
        setLookupEquipment([]);
        setBranchEquipmentLabel("");
        return;
      }
      setClientInn(res.inn || digits);
      if (res.name) setClientName(res.name);
      if (res.address) setAddress(res.address);
      if (res.onContract) setSkipInvoice(true);
      const branches = Array.isArray(res.branches) ? res.branches : [];
      const equipment = Array.isArray(res.equipment) ? res.equipment : [];
      setLookupBranches(branches);
      setLookupEquipment(equipment);
      const autoBranch = branches.length === 1 ? branches[0].id : "";
      if (autoBranch) applyBranchSelection(autoBranch, branches, equipment);
      else {
        setBranchId("");
        setBranchEquipmentLabel("");
        setObjectName(res.objectName || "");
      }
      setClientLookupHint([res.kindLabel, res.inn ? `ИНН ${res.inn}` : ""].filter(Boolean).join(" · "));
    } catch (err) {
      if (seq !== innLookupSeq.current) return;
      setClientLookupHint(fail(err));
    } finally {
      if (seq === innLookupSeq.current) setClientLookupBusy(false);
    }
  }

  function onClientFieldChange(value: string) {
    setClientName(value);
    const digits = value.replace(/\D/g, "");
    const mostlyInn = digits.length >= 10 && digits.length === value.replace(/\s/g, "").length;
    if (innLookupTimer.current) clearTimeout(innLookupTimer.current);
    if (!mostlyInn) {
      setClientLookupHint("");
      return;
    }
    setClientInn(digits);
    innLookupTimer.current = setTimeout(() => {
      void lookupClientByInn(digits);
    }, 350);
  }

  async function createJob(e: FormEvent) {
    e.preventDefault();
    setError("");
    const text = jobDescription.trim();
    if (text.length < 3) {
      setError("Напишите описание — после этого заявка попадёт в пул.");
      return;
    }
    const eqLabel = branchEquipmentLabel.trim();
    const br = lookupBranches.find((b) => b.id === branchId);
    const created = await api<Job>("/api/v1/engineering/jobs", {
      method: "POST",
      body: JSON.stringify({
        title: title.trim() || "Новая заявка",
        kind,
        description: [eqLabel ? `Оборудование: ${eqLabel}` : "", text].filter(Boolean).join("\n"),
        client_in_office: inOffice,
        amount: Number(amount) || 0,
        priority,
        object_name: br?.name || objectName || "",
        address,
        client_name: clientName,
        client_inn: clientInn || (clientName.replace(/\D/g, "").length >= 10 ? clientName.replace(/\D/g, "") : ""),
        skip_invoice: skipInvoice,
        starts_at: slotIsoValue || null,
      }),
    });
    setCreating(false);
    setTitle("");
    setJobDescription("");
    setLookupBranches([]);
    setBranchId("");
    setLookupEquipment([]);
    setBranchEquipmentLabel("");
    setClientName("");
    setClientInn("");
    setClientLookupHint("");
    setObjectName("");
    setAddress("");
    setSkipInvoice(false);
    setAmount("");
    setSlotIsoValue("");
    await load();
    setSelectedId(created.id);
    setView("detail");
    setTab("comments");
  }

  async function saveMeta() {
    if (!job || job.status === "done") return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: job.title,
        priority: priority || job.priority || "normal",
        object_name: objectName,
        address,
        client_name: clientName,
        amount: Number(amount) || 0,
        skip_invoice: skipInvoice,
      }),
    });
    await load();
    await loadDetail(job.id);
  }

  async function patchChecklist(action: string, extra: Record<string, unknown> = {}) {
    if (!job) return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}/checklist`, {
      method: "PATCH",
      body: JSON.stringify({ action, ...extra }),
    });
    await load();
    await loadDetail(job.id);
  }

  async function sendClientNotify(kindNotify: "checklist" | "done", conversationId: string) {
    if (!job) return;
    setError("");
    setSendingChannel(conversationId);
    try {
      const path = kindNotify === "checklist"
        ? `/api/v1/engineering/jobs/${job.id}/notify-checklist`
        : `/api/v1/engineering/jobs/${job.id}/notify-done`;
      const res = await api<{ ok: boolean; deliveryNote?: string }>(path, {
        method: "POST",
        body: JSON.stringify({ conversation_id: conversationId }),
      });
      if (!res.ok) setError(res.deliveryNote || "Не удалось отправить");
      await load();
      await loadDetail(job.id);
    } finally {
      setSendingChannel("");
    }
  }

  async function addComment(e: FormEvent) {
    e.preventDefault();
    if (!job || !comment.trim()) return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: comment }),
    });
    setComment("");
    await loadDetail(job.id);
  }

  async function addChild(e: FormEvent) {
    e.preventDefault();
    if (!job) return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}/children`, {
      method: "POST",
      body: JSON.stringify({
        title: childTitle.trim() || "Вложенная заявка",
        kind: childKind,
        client_name: job.clientName || "",
        object_name: job.objectName || "",
        address: job.address || "",
      }),
    });
    setChildTitle("");
    await load();
    await loadDetail(job.id);
  }

  async function addSpec(e: FormEvent) {
    e.preventDefault();
    if (!job || !specName.trim()) return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}/spec`, {
      method: "POST",
      body: JSON.stringify({
        name: specName,
        qty: Number(specQty) || 1,
        unit: specUnit || "шт",
      }),
    });
    setSpecName("");
    setSpecQty("1");
    await loadDetail(job.id);
  }

  async function removeSpec(lineId: string) {
    if (!job) return;
    setError("");
    await api(`/api/v1/engineering/jobs/${job.id}/spec/${lineId}`, { method: "DELETE" });
    await loadDetail(job.id);
  }

  async function uploadDoc(file: File) {
    if (!job) return;
    setDocsBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("entity_type", "engineering_job");
      form.append("entity_id", job.id);
      await api("/api/v1/files", { method: "POST", body: form });
      await loadDetail(job.id);
    } finally {
      setDocsBusy(false);
    }
  }

  async function unlinkDoc(linkId: string) {
    if (!job) return;
    setError("");
    await api(`/api/v1/files/links/${linkId}`, { method: "DELETE" });
    await loadDetail(job.id);
  }

  async function addChecklistTemplate(e: FormEvent) {
    e.preventDefault();
    setError("");
    await api("/api/v1/engineering/checklists", {
      method: "POST",
      body: JSON.stringify({
        title: listTitle,
        kind,
        client_in_office: inOffice,
        items: listItems.split("\n"),
      }),
    });
    setListTitle("");
    setListItems("");
    await load();
  }

  function act(path: string, body?: unknown) {
    void run(path, body).catch((err) => setError(fail(err)));
  }

  async function removeJob(row: Job) {
    if (!data?.canManage) return;
    const title = row.title || row.kindLabel || "заявку";
    if (!window.confirm(`Удалить заявку «${title}»?`)) return;
    setError("");
    try {
      const removed = await api<{ cardId?: string }>(`/api/v1/engineering/jobs/${row.id}`, { method: "DELETE" });
      const cardId = boardCardId(removed.cardId || row.cardId);
      if (cardId) await deleteCard(cardId);
      if (selectedId === row.id) {
        setSelectedId(null);
        setView("list");
      }
      await load();
    } catch (err) {
      setError(fail(err));
    }
  }

  function openJob(id: string) {
    setSelectedId(id);
    setView("detail");
    setTab("comments");
    const found = data?.jobs.find((row) => row.id === id);
    setClientName(found?.clientName || "");
    setObjectName(found?.objectName || "");
    setAddress(found?.address || "");
    setSkipInvoice(!!found?.skipInvoice);
    setPriority(found?.priority || "normal");
    setAmount(found?.amount ? String(found.amount) : "");
  }

  useEffect(() => {
    if (!job) return;
    setClientName(job.clientName || "");
    setObjectName(job.objectName || "");
    setAddress(job.address || "");
    setSkipInvoice(!!job.skipInvoice);
    setPriority(job.priority || "normal");
    setAmount(job.amount ? String(job.amount) : "");
  }, [job?.id, job?.clientName, job?.objectName, job?.address, job?.skipInvoice, job?.priority, job?.amount]);

  useEffect(() => {
    if (!creating) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setCreating(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [creating]);

  const checklist = job ? normalizeChecklist(job.checklist) : [];
  const doneCount = checklist.filter((item) => item.done).length;
  const openChecklist = checklist.filter((item) => !item.done && item.text.trim());
  const closeBlockers = (() => {
    const reasons: string[] = [];
    if (!job || job.status === "done") return reasons;
    if (job.status === "pool") reasons.push("Сначала возьмите задачу в работу.");
    if (openChecklist.length) {
      const preview = openChecklist.slice(0, 5).map((item) => item.text).join("; ");
      const more = openChecklist.length > 5 ? ` и ещё ${openChecklist.length - 5}` : "";
      reasons.push(`Не отмечены пункты чек-листа: ${preview}${more}.`);
    }
    if (!doneComment.trim()) reasons.push("Нужно написать, что было сделано.");
    return reasons;
  })();

  async function confirmClose(useAi: boolean) {
    if (!job) return;
    setCloseError("");
    if (job.status === "pool") {
      setCloseError("Сначала возьмите задачу в работу");
      return;
    }
    if (openChecklist.length) {
      setCloseError(closeBlockers.find((r) => r.includes("чек-листа")) || "Сначала отметьте чек-лист");
      return;
    }
    if (!doneComment.trim()) {
      setCloseError("Напишите, что было сделано");
      return;
    }
    setCloseBusy(true);
    try {
      await run(`/api/v1/engineering/jobs/${job.id}/done`, {
        comment: doneComment,
        recommendations,
        use_ai: useAi,
      });
      setClosing(false);
      setDoneComment("");
      setRecommendations("");
    } catch (err) {
      setCloseError(fail(err));
    } finally {
      setCloseBusy(false);
    }
  }

  const slotGrid = (
    <SlotGrid
      day={slotDay}
      onDay={(value) => { setSlotDay(value); setSlotIsoValue(""); }}
      duration={duration}
      durationHint={(job?.kind || kind) === "diagnostics" && (job ? job.clientInOffice : inOffice) ? " · клиент в офисе" : ""}
      slots={slots}
      selected={slotIsoValue}
      onSelect={setSlotIsoValue}
      busyStarts={busyStarts}
    />
  );

  return (
    <section className={styles.desk} data-engineering="">
      <header className={styles.head}>
        <div>
          <h2>{readOnly ? "Задачи инженеров" : "Инженерный отдел"}</h2>
          <p>{readOnly ? "Статус, ответственный и ход работы. Менять заявку может инженерный отдел." : "Список заявок, карточка, чек-лист и ручная отправка в мессенджер."}</p>
        </div>
        <div className={styles.headActions}>
          {view !== "list" ? (
            <button className="btn" type="button" onClick={() => { setView("list"); setSelectedId(null); }}>
              К списку
            </button>
          ) : null}
          {!readOnly && data?.canManage ? (
            <button className="btn" type="button" onClick={() => setView("settings")}>Настройки</button>
          ) : null}
          {readOnly ? null : (
            <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>Новая заявка</button>
          )}
        </div>
      </header>

      <div className={fnsOk ? `${styles.fns} ${styles.fnsOk}` : `${styles.fns} ${styles.fnsBad}`} title={data?.fns.detail || "Проверяем сайт ФНС"}>
        <i className={styles.lamp} />
        <span>ФНС</span>
        <strong>{data ? (fnsOk ? "Работает" : "Не отвечает") : "…"}</strong>
      </div>

      {error ? <p className="error">{error}</p> : null}

      {view === "list" ? (
        <>
          <div className={styles.stats}>
            {(data?.stats?.length ? data.stats : [{ name: data?.canManage ? "Отдел" : "Мои задачи", active: 0, waiting: 0, done: 0, kpi: 0 }]).map((row) => (
              <div className={styles.stat} key={`${row.name}-${row.active}-${row.done}-${row.kpi}`}>
                <b>{row.name || "Пул"}</b>
                <span>{row.active} в работе · {row.waiting} ждут · {row.done} готово</span>
                <span>KPI {money(row.kpi)} ₽</span>
              </div>
            ))}
          </div>

          <div className={styles.toolbar}>
            <input
              className={styles.search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по теме, клиенту, объекту…"
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Все статусы</option>
              {Object.entries(STATUS).map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </div>

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>№</th>
                  <th>Тема</th>
                  <th>Клиент</th>
                  <th>Ответственный</th>
                  <th>Объект</th>
                  <th>Статус</th>
                  {!readOnly && data?.canManage ? <th></th> : null}
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={!readOnly && data?.canManage ? 8 : 7} className={styles.emptyCell}>Заявок пока нет</td>
                  </tr>
                ) : filtered.map((row) => (
                  <tr
                    key={row.id}
                    className={`${styles.clickRow} ${rowAccentClass(row)}`}
                    onClick={() => openJob(row.id)}
                  >
                    <td className={styles.mono}>{dayWhen(jobDate(row))}</td>
                    <td className={styles.mono}>
                      {row.priority === "high" || (row.status === "active" && row.endsAt && new Date(row.endsAt).getTime() < Date.now()) ? (
                        <span className={styles.urgentMark} title="Срочно / просрочен слот">!</span>
                      ) : null}
                      {row.shortId || row.id.slice(0, 8)}
                    </td>
                    <td>
                      <b>{row.title || row.kindLabel}</b>
                      <small>
                        {row.sourceLabel || row.kindLabel}
                        {row.sabyId && !row.sourceLabel ? " · СБИС" : ""}
                        {row.kindLabel && row.sourceLabel ? ` · ${row.kindLabel}` : ""}
                        {row.skipInvoice ? " · без счёта" : ""}
                      </small>
                    </td>
                    <td>
                      <span className={styles.clientCell}>
                        <i className={`${styles.clientDot} ${clientDotClass(row)}`} aria-hidden />
                        <span>
                          {row.clientName || (row.sabyInn ? `ИНН ${row.sabyInn}` : "—")}
                          {row.clientName && row.sabyInn ? (
                            <small style={{ display: "block" }}>ИНН {row.sabyInn}</small>
                          ) : null}
                        </span>
                      </span>
                    </td>
                    <td>{row.assigneeName || "—"}</td>
                    <td>{row.objectName || "—"}</td>
                    <td>
                      <span className={`${styles.badge} ${statusClass(row.status)}`}>
                        {STATUS[row.status] || row.status}
                      </span>
                    </td>
                    {!readOnly && data?.canManage ? (
                      <td>
                        <button
                          className={`btn ${styles.deleteBtn}`}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void removeJob(row);
                          }}
                        >
                          Удалить
                        </button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {view === "detail" && job ? (
        <div className={styles.detail} data-tick={nowTick}>
          <div className={styles.detailMain}>
            <header className={styles.detailHead}>
              <div>
                <p className={styles.mono}>#{job.shortId || job.id.slice(0, 8)}</p>
                <h3>{job.title || job.kindLabel}</h3>
                <JobDescriptionSections job={job} />
                <p className={styles.hint}>
                  {[
                    jobDate(job) ? `Дата ${dayWhen(jobDate(job))}` : "",
                    job.sourceLabel || "",
                    job.skipInvoice ? "без счёта" : "",
                  ].filter(Boolean).join(" · ") || null}
                </p>
                {job.skipInvoice ? (
                  <p className={styles.contractFlag}>На договоре — задача без счёта</p>
                ) : null}
              </div>
              {!readOnly && data?.canManage ? (
                <button className={`btn ${styles.deleteBtn}`} type="button" onClick={() => void removeJob(job)}>
                  Удалить
                </button>
              ) : null}
            </header>

            <section className={styles.card}>
              <div className={styles.sectionHead}>
                <h4>Чек-лист</h4>
                <span>{doneCount}/{checklist.length}</span>
              </div>
              <ul className={styles.checkList}>
                {checklist.map((item) => (
                  <li key={item.id}>
                    <label className={styles.checkRow}>
                      <input
                        type="checkbox"
                        checked={item.done}
                        disabled={readOnly || job.status === "done"}
                        onChange={() => void patchChecklist("toggle", { item_id: item.id, done: !item.done }).catch((err) => setError(fail(err)))}
                      />
                      <span className={item.done ? styles.checkDone : undefined}>{item.text}</span>
                    </label>
                    {!readOnly && job.status !== "done" ? (
                      <button
                        className={styles.iconBtn}
                        type="button"
                        aria-label="Удалить пункт"
                        onClick={() => void patchChecklist("remove", { item_id: item.id }).catch((err) => setError(fail(err)))}
                      >
                        ×
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {!readOnly && job.status !== "done" ? (
                <div className={styles.inlineForm}>
                  <input
                    value={checkItem}
                    onChange={(e) => setCheckItem(e.target.value)}
                    placeholder="Новый пункт"
                  />
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      if (!checkItem.trim()) return;
                      void patchChecklist("add", { text: checkItem }).then(() => setCheckItem("")).catch((err) => setError(fail(err)));
                    }}
                  >
                    Добавить
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      setError("");
                      setPickingTemplate(true);
                    }}
                  >
                    Из шаблона вида работ
                  </button>
                </div>
              ) : null}
            </section>

            <div className={styles.tabs}>
              {([
                ["comments", `Комментарии${comments.length ? ` (${comments.length})` : ""}`],
                ["nested", `Вложенные${children.length ? ` (${children.length})` : ""}`],
                ["spec", `Спецификация${specLines.length ? ` (${specLines.length})` : ""}`],
                ["docs", `Документы${docs.length ? ` (${docs.length})` : ""}`],
              ] as [TabId, string][]).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={tab === id ? styles.tabOn : styles.tab}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === "comments" ? (
              <section className={styles.card}>
                <ul className={styles.feed}>
                  {comments.length === 0 ? <li className={styles.hint}>Комментариев пока нет</li> : null}
                  {comments.map((item) => (
                    <li key={item.id}>
                      <b>{item.userName || "Сотрудник"}</b>
                      <small>{when(item.createdAt)}</small>
                      <p>{item.body}</p>
                    </li>
                  ))}
                </ul>
                {readOnly ? null : (
                <form className={styles.inlineForm} onSubmit={(e) => void addComment(e).catch((err) => setError(fail(err)))}>
                  <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Написать комментарий" />
                  <button className="btn btn-primary" type="submit">Отправить</button>
                </form>
                )}
              </section>
            ) : null}

            {tab === "nested" ? (
              <section className={styles.card}>
                <ul className={styles.list}>
                  {children.length === 0 ? <li className={styles.hint}>Вложенных заявок нет</li> : null}
                  {children.map((item) => (
                    <li className={styles.row} key={item.id}>
                      <div>
                        <b>{item.title || item.kindLabel}</b>
                        <small>{STATUS[item.status] || item.status} · {item.assigneeName || "без ответственного"}</small>
                      </div>
                      <button className="btn" type="button" onClick={() => openJob(item.id)}>Открыть</button>
                    </li>
                  ))}
                </ul>
                {readOnly ? null : (
                <form className={styles.inlineForm} onSubmit={(e) => void addChild(e).catch((err) => setError(fail(err)))}>
                  <input value={childTitle} onChange={(e) => setChildTitle(e.target.value)} placeholder="Тема вложенной заявки" />
                  <select value={childKind} onChange={(e) => setChildKind(e.target.value)}>
                    {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                  <button className="btn btn-primary" type="submit">Создать</button>
                </form>
                )}
              </section>
            ) : null}

            {tab === "spec" ? (
              <section className={styles.card}>
                <ul className={styles.list}>
                  {specLines.length === 0 ? <li className={styles.hint}>Строк спецификации нет</li> : null}
                  {specLines.map((line) => (
                    <li className={styles.row} key={line.id}>
                      <div>
                        <b>{line.name}</b>
                        <small>{line.qty} {line.unit}{line.note ? ` · ${line.note}` : ""}</small>
                      </div>
                      {readOnly ? null : <button className="btn" type="button" onClick={() => void removeSpec(line.id).catch((err) => setError(fail(err)))}>Удалить</button>}
                    </li>
                  ))}
                </ul>
                {readOnly ? null : (
                <form className={styles.inlineForm} onSubmit={(e) => void addSpec(e).catch((err) => setError(fail(err)))}>
                  <input value={specName} onChange={(e) => setSpecName(e.target.value)} placeholder="Наименование" />
                  <input value={specQty} onChange={(e) => setSpecQty(e.target.value)} inputMode="decimal" placeholder="Кол-во" />
                  <input value={specUnit} onChange={(e) => setSpecUnit(e.target.value)} placeholder="Ед." />
                  <button className="btn btn-primary" type="submit">Добавить</button>
                </form>
                )}
              </section>
            ) : null}

            {tab === "docs" ? (
              <section className={styles.card}>
                <ul className={styles.list}>
                  {docs.length === 0 ? <li className={styles.hint}>Документов нет</li> : null}
                  {docs.map((file) => (
                    <li className={styles.row} key={file.link_id}>
                      <a href={`/api/v1/files/${file.id}/content`} target="_blank" rel="noreferrer">{file.original_name}</a>
                      {readOnly ? null : <button className="btn" type="button" onClick={() => void unlinkDoc(file.link_id).catch((err) => setError(fail(err)))}>Отвязать</button>}
                    </li>
                  ))}
                </ul>
                {readOnly ? null : (
                <label className={styles.fileBtn}>
                  <span className="btn">{docsBusy ? "Загрузка…" : "Загрузить файл"}</span>
                  <input
                    type="file"
                    disabled={docsBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadDoc(file).catch((err) => setError(fail(err)));
                      e.target.value = "";
                    }}
                  />
                </label>
                )}
              </section>
            ) : null}
          </div>

          <aside className={styles.side}>
            {dealHref(job) ? (
              <a className="btn btn-primary" href={dealHref(job)} style={{ display: "block", textAlign: "center" }}>
                Сделка в CRM
              </a>
            ) : null}
            <section className={styles.card}>
              <h4>Статус</h4>
              <span className={`${styles.badge} ${statusClass(job.status)}`}>{STATUS[job.status] || job.status}</span>
              <label className={styles.field}>
                <span>Приоритет</span>
                <select
                  value={priority}
                  disabled={readOnly || job.status === "done"}
                  onChange={(e) => setPriority(e.target.value)}
                >
                  {Object.entries(PRIORITY).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <p className={styles.hint}>Ответственный: {job.assigneeName || "не назначен"}</p>
              <p className={styles.hint}>
                Слот: {when(job.startsAt)}{job.endsAt ? ` — ${when(job.endsAt)}` : ""}
                {(job.status === "active" || job.status === "waiting") && job.endsAt ? ` · ${remainLabel(job.endsAt)}` : ""}
              </p>
              {job.status === "done" ? <p className={styles.hint}>KPI {money(job.kpi)} ₽ · {job.recommendations}</p> : null}
              {readOnly ? null : (
              <div className={styles.actions}>
                {job.status === "pool" ? (
                  <button className="btn btn-primary" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/take`)}>Взять</button>
                ) : null}
                {job.status === "active" ? (
                  <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/blocked`)}>Не могу выполнить</button>
                ) : null}
                {job.status !== "done" ? (
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => {
                      setCloseError("");
                      setClosing(true);
                    }}
                  >
                    Закрыть
                  </button>
                ) : null}
              </div>
              )}
            </section>

            <div className={styles.tabs}>
              {([
                ["fields", "Поля"],
                ["time", "Время"],
                ["link", "Связь"],
              ] as ["fields" | "time" | "link", string][]).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={sideTab === id ? styles.tabOn : styles.tab}
                  onClick={() => setSideTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>

            {sideTab === "fields" ? (
              <section className={styles.card}>
                {job.sabyId ? (
                  <p className={styles.hint}>СБИС: {job.sabyTitle || job.sabyId}{job.sabyInn ? ` · ИНН ${job.sabyInn}` : ""}</p>
                ) : null}
                <label className={styles.field}>
                  <span>Клиент</span>
                  <input value={clientName} disabled={readOnly || job.status === "done"} onChange={(e) => setClientName(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span>Объект</span>
                  <input value={objectName} disabled={readOnly || job.status === "done"} onChange={(e) => setObjectName(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span>Адрес</span>
                  <input value={address} disabled={readOnly || job.status === "done"} onChange={(e) => setAddress(e.target.value)} />
                </label>
                <label className={styles.field}>
                  <span>Сумма, ₽</span>
                  <input value={amount} disabled={readOnly || job.status === "done"} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
                </label>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={skipInvoice}
                    disabled={readOnly || job.status === "done"}
                    onChange={(e) => setSkipInvoice(e.target.checked)}
                  />
                  <span>На договоре — без счёта</span>
                </label>
                {!readOnly && job.status !== "done" ? (
                  <button className="btn" type="button" onClick={() => void saveMeta().catch((err) => setError(fail(err)))}>
                    Сохранить поля
                  </button>
                ) : null}
              </section>
            ) : null}

            {sideTab === "time" && !readOnly && job.status !== "done" ? (
              <section className={styles.card}>
                <h4>Время</h4>
                {slotGrid}
                <div className={styles.actions}>
                  <button className="btn btn-primary" type="button" disabled={!slotIsoValue} onClick={() => act(`/api/v1/engineering/jobs/${job.id}/schedule`, { starts_at: slotIsoValue || null })}>
                    Поставить время
                  </button>
                  <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/schedule`, { starts_at: null })}>
                    Система назначит
                  </button>
                </div>
                <label className={styles.field}>
                  <span>Комментарий ожидания</span>
                  <input value={waitComment} onChange={(e) => setWaitComment(e.target.value)} placeholder="Какие данные ждём" />
                </label>
                <div className={styles.actions}>
                  <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/waiting`, { comment: waitComment })}>В ожидание</button>
                  <button className="btn" type="button" onClick={() => act(`/api/v1/engineering/jobs/${job.id}/more-time`, { reason: waitComment || "Нужно ещё время", minutes: 30 })}>Ещё 30 мин</button>
                </div>
              </section>
            ) : null}
            {sideTab === "time" && job.status === "done" ? (
              <section className={styles.card}><p className={styles.hint}>Заявка закрыта.</p></section>
            ) : null}

            {sideTab === "link" ? (
            <section className={styles.card}>
              <h4>Мессенджер</h4>
              {readOnly ? <p className={styles.hint}>Отправку клиенту делает инженерный отдел.</p> : (
              <div className={styles.actions}>
                {channels.map((ch) => (
                  <button
                    key={ch.conversationId}
                    className="btn btn-primary"
                    type="button"
                    disabled={!checklist.length || sendingChannel === ch.conversationId || job.status === "done"}
                    title={ch.preview || ch.label}
                    onClick={() => void sendClientNotify("checklist", ch.conversationId).catch((err) => setError(fail(err)))}
                  >
                    {sendingChannel === ch.conversationId ? "Отправка…" : `Запросить данные → ${ch.label}`}
                  </button>
                ))}
                {job.status === "done"
                  ? channels.map((ch) => (
                    <button
                      key={`done-${ch.conversationId}`}
                      className="btn"
                      type="button"
                      disabled={sendingChannel === ch.conversationId}
                      onClick={() => void sendClientNotify("done", ch.conversationId).catch((err) => setError(fail(err)))}
                    >
                      {sendingChannel === ch.conversationId ? "Отправка…" : `Итог → ${ch.label}`}
                    </button>
                  ))
                  : null}
              </div>
              )}
              {!channels.length ? <p className={styles.hint}>{channelsHint || "Чатов клиента не найдено"}</p> : null}
              {job.deliveryNote ? <p className={styles.hint}>Доставка: {job.deliveryNote}</p> : null}
            </section>
            ) : null}
          </aside>
        </div>
      ) : null}

      {view === "settings" && !readOnly && data?.canManage ? (
        <div className={styles.setup}>
          <form className={styles.card} onSubmit={(e) => {
            e.preventDefault();
            void api("/api/v1/engineering/skills", {
              method: "PUT",
              body: JSON.stringify({ user_id: skillUser, skills: skillSet, accreditation: skillAccredited }),
            })
              .then(() => load())
              .catch((err) => setError(fail(err)));
          }}>
            <h3>Навыки</h3>
            <label className={styles.field}>
              <span>Сотрудник</span>
              <select value={skillUser} onChange={(e) => setSkillUser(e.target.value)} required>
                <option value="">Выберите</option>
                {board.users.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
            <div className={styles.checks}>
              {KINDS.map(([id, label]) => (
                <label className={styles.check} key={id}>
                  <input
                    type="checkbox"
                    checked={skillSet.includes(id)}
                    onChange={(e) => {
                      setSkillSet((current) => e.target.checked ? [...current, id] : current.filter((item) => item !== id));
                      if (e.target.checked) {
                        setSkillAccredited((current) => ({ ...current, [id]: current[id] ?? true }));
                      }
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            {skillSet.length > 0 ? (
              <div className={styles.checks}>
                {skillSet.map((id) => (
                  <label className={styles.check} key={`acc-${id}`}>
                    <input
                      type="checkbox"
                      checked={skillAccredited[id] !== false}
                      onChange={(e) => setSkillAccredited((current) => ({ ...current, [id]: e.target.checked }))}
                    />
                    <span>Подтверждён: {KINDS.find(([k]) => k === id)?.[1] || id}</span>
                  </label>
                ))}
              </div>
            ) : null}
            <div className={styles.actions}>
              <button className="btn" type="submit">Сохранить навыки</button>
            </div>
          </form>

          <form className={styles.card} onSubmit={(e) => void addChecklistTemplate(e).catch((err) => setError(fail(err)))}>
            <h3>Шаблоны чек-листов</h3>
            <label className={styles.field}>
              <span>Название</span>
              <input value={listTitle} onChange={(e) => setListTitle(e.target.value)} required />
            </label>
            <label className={styles.field}>
              <span>Вид работ</span>
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label className={styles.field}>
              <span>Пункты, каждый с новой строки</span>
              <textarea value={listItems} onChange={(e) => setListItems(e.target.value)} />
            </label>
            <div className={styles.actions}>
              <button className="btn" type="submit">Сохранить шаблон</button>
            </div>
            {data.checklists.length > 0 ? (
              <ul className={styles.list}>
                {data.checklists.map((item) => (
                  <li key={item.id}><b>{item.title}</b> <small>{KINDS.find(([id]) => id === item.kind)?.[1] || item.kind} · {item.items.length} п.</small></li>
                ))}
              </ul>
            ) : null}
          </form>
        </div>
      ) : null}

      {creating ? (
        <div
          className={styles.dialog}
          role="dialog"
          aria-modal="true"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreating(false);
          }}
        >
          <form
            className={styles.dialogCard}
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => void createJob(e).catch((err) => setError(fail(err)))}
          >
            <h3>Новая заявка</h3>
            <label className={styles.field}>
              <span>Тема</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Например: Ремонт ККТ" />
            </label>
            <label className={styles.field}>
              <span>Описание</span>
              <textarea
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                required
                rows={4}
                placeholder="Что сделать, симптомы, что уже проверили"
              />
            </label>
            <div className={styles.grid}>
              <label className={styles.field}>
                <span>Вид работ</span>
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <label className={styles.field}>
                <span>Приоритет</span>
                <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                  {Object.entries(PRIORITY).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
            </div>
            <label className={styles.field}>
              <span>Клиент (можно ввести ИНН)</span>
              <input
                value={clientName}
                onChange={(e) => onClientFieldChange(e.target.value)}
                onBlur={() => {
                  const digits = (clientInn || clientName).replace(/\D/g, "");
                  if (digits.length === 10 || digits.length === 12) void lookupClientByInn(digits);
                }}
                placeholder="Название или ИНН 10/12 цифр"
                autoComplete="off"
              />
              {clientLookupBusy || clientLookupHint ? (
                <small className={styles.hint}>{clientLookupBusy ? "Ищем контрагента…" : clientLookupHint}</small>
              ) : null}
            </label>
            <label className={styles.field}>
              <span>ИНН</span>
              <input
                value={clientInn}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, "").slice(0, 12);
                  setClientInn(digits);
                  if (innLookupTimer.current) clearTimeout(innLookupTimer.current);
                  if (digits.length === 10 || digits.length === 12) {
                    innLookupTimer.current = setTimeout(() => void lookupClientByInn(digits), 300);
                  }
                }}
                inputMode="numeric"
                placeholder="10 или 12 цифр"
              />
            </label>
            <label className={styles.field}>
              <span>Филиалы</span>
              <select
                value={branchId}
                onChange={(e) => applyBranchSelection(e.target.value)}
                disabled={!lookupBranches.length}
              >
                <option value="">
                  {lookupBranches.length ? "— выберите филиал —" : "Сначала укажите ИНН с филиалами в CRM"}
                </option>
                {lookupBranches.map((br) => (
                  <option key={br.id} value={br.id}>
                    {[br.name, br.address, br.phone].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
            </label>
            {branchId ? (
              <label className={styles.field}>
                <span>Оборудование</span>
                <input readOnly value={branchEquipmentLabel} placeholder="На точке оборудование не указано в карточке клиента" />
              </label>
            ) : null}
            <label className={styles.field}>
              <span>Адрес</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span>Сумма, ₽</span>
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={inOffice} onChange={(e) => setInOffice(e.target.checked)} />
              <span>Клиент в офисе</span>
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={skipInvoice} onChange={(e) => setSkipInvoice(e.target.checked)} />
              <span>На договоре — без счёта</span>
            </label>
            {slotGrid}
            <div className={styles.actions}>
              <button className="btn btn-primary" type="submit">Создать</button>
              <button className="btn" type="button" onClick={() => setCreating(false)}>Отмена</button>
            </div>
          </form>
        </div>
      ) : null}

      {pickingTemplate && job ? (
        <div
          className={styles.dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="eng-tpl-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPickingTemplate(false);
          }}
        >
          <div className={styles.dialogCard} onMouseDown={(e) => e.stopPropagation()}>
            <h3 id="eng-tpl-title">Шаблон чек-листа</h3>
            {templateChoices.length === 0 ? (
              <div className={styles.closeWarn}>
                <b>Шаблонов пока нет</b>
                <ul>
                  <li>Откройте «Настройки» инженерного отдела и создайте шаблон чек-листа для вида работ.</li>
                </ul>
              </div>
            ) : (
              <ul className={styles.list}>
                {templateChoices.map((tpl) => {
                  const kindLabel = KINDS.find(([id]) => id === tpl.kind)?.[1] || tpl.kind;
                  const office =
                    tpl.clientInOffice === true ? " · клиент в офисе" : tpl.clientInOffice === false ? " · выезд" : "";
                  return (
                    <li className={styles.row} key={tpl.id}>
                      <div>
                        <b>{tpl.title}</b>
                        <small>
                          {kindLabel}
                          {office} · {tpl.items.length} п.
                        </small>
                      </div>
                      <button
                        className="btn btn-primary"
                        type="button"
                        onClick={() => {
                          void patchChecklist("apply_template", { checklist_id: tpl.id })
                            .then(() => setPickingTemplate(false))
                            .catch((err) => setError(fail(err)));
                        }}
                      >
                        Подставить
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className={styles.actions}>
              <button className="btn" type="button" onClick={() => setPickingTemplate(false)}>Закрыть</button>
              {data?.canManage ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setPickingTemplate(false);
                    setView("settings");
                  }}
                >
                  К настройкам шаблонов
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {closing && job ? (
        <div
          className={styles.dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="eng-close-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !closeBusy) setClosing(false);
          }}
        >
          <div className={styles.dialogCard} onMouseDown={(e) => e.stopPropagation()}>
            <h3 id="eng-close-title">Закрытие заявки</h3>
            <p className={styles.hint}>
              {job.title || job.kindLabel}
              {job.clientName ? ` · ${job.clientName}` : ""}
            </p>

            {closeBlockers.length ? (
              <div className={styles.closeWarn}>
                <b>Пока закрыть нельзя</b>
                <ul>
                  {closeBlockers.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <label className={styles.field}>
              <span>Что было сделано</span>
              <textarea
                value={doneComment}
                onChange={(e) => {
                  setDoneComment(e.target.value);
                  if (closeError) setCloseError("");
                }}
                rows={4}
                placeholder="Кратко опишите выполненную работу…"
                disabled={closeBusy}
              />
            </label>
            <label className={styles.field}>
              <span>Рекомендации клиенту (необязательно)</span>
              <textarea
                value={recommendations}
                onChange={(e) => setRecommendations(e.target.value)}
                rows={3}
                placeholder="Что посоветовать дальше…"
                disabled={closeBusy}
              />
            </label>
            {closeError ? <p className="error">{closeError}</p> : null}
            <div className={styles.actions}>
              <button
                className="btn btn-primary"
                type="button"
                disabled={closeBusy || openChecklist.length > 0 || job.status === "pool"}
                onClick={() => void confirmClose(false)}
              >
                {closeBusy ? "Закрываем…" : "Закрыть задачу"}
              </button>
              <button
                className="btn"
                type="button"
                disabled={closeBusy || openChecklist.length > 0 || job.status === "pool"}
                onClick={() => void confirmClose(true)}
              >
                Закрыть с ИИ
              </button>
              <button className="btn" type="button" disabled={closeBusy} onClick={() => setClosing(false)}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {prompt ? (
        <div className={styles.dialog} role="dialog" aria-modal="true">
          <article className={styles.dialogCard}>
            <h3>{prompt.title || prompt.kindLabel}</h3>
            <p>Прошло 4 часа. Вернуть задачу в работу?</p>
            {prompt.waitingComment ? <p className={styles.hint}>{prompt.waitingComment}</p> : null}
            <div className={styles.actions}>
              <button className="btn btn-primary" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: true }).then(() => setPrompt(null))}>Да, в работу</button>
              <button className="btn" type="button" onClick={() => void run(`/api/v1/engineering/jobs/${prompt.id}/resume`, { yes: false }).then(() => setPrompt(null))}>Нет, ещё ждём</button>
            </div>
          </article>
        </div>
      ) : null}
    </section>
  );
}
