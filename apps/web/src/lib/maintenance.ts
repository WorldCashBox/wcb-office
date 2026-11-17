export type MaintenancePlan = {
  id: string; client_id: string | null; client_name: string; title: string;
  equipment_id: string | null; equipment_name: string;
  responsible_id: string | null; responsible_name: string;
  next_date: string; interval_months: number; prepare_days: number; prepare_date: string;
  checklist: string[]; note: string; status: string; state: string; version: number; can_edit: boolean;
  auto_tasks: boolean; department: string | null; automation_error: string | null;
  task_options?: {priority?:number;estimateMin?:number|null;assigneeIds?:string[];projectIds?:string[];tagIds?:string[];customFieldValues?:Record<string,string>};
  issue: {status: string; task_state: string | null; error: string | null; task_url: string | null; attempts: number} | null;
};
export type MaintenanceHistory = {
  id: string; scheduled_date: string; completed_date: string; recorded_by_name: string;
  snapshot: { title: string; equipment_name: string; responsible_name: string; checklist: string[]; source?: string; task_id?: string; department?: string; completed_by_name?: string };
  note: string;
};
export const INTERVALS = [
  { value: "0", label: "Разовая работа" }, { value: "1", label: "Каждый месяц" },
  { value: "3", label: "Каждые 3 месяца" }, { value: "6", label: "Каждые 6 месяцев" },
  { value: "12", label: "Каждый год" },
];
export const MAINTENANCE_DEPARTMENTS = [
  {value:"engineering",label:"Инженеры"}, {value:"managers",label:"Менеджеры"},
  {value:"development",label:"Разработка"}, {value:"marketing",label:"Маркетинг"},
];
export const MAINTENANCE_STATES: Record<string, string> = {
  scheduled: "Запланировано", prepare: "Пора подготовиться", overdue: "Просрочено",
  paused: "На паузе", completed: "Выполнено", archived: "В архиве",
};
export function maintenanceToday() {
  const parts = new Intl.DateTimeFormat("en", {timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(new Date());
  const part = (name: string) => parts.find(p => p.type === name)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function maintenanceDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("ru-RU", {day: "numeric", month: "short", year: "numeric"}).replace(/\s?г\.$/, "");
}

export function maintenancePreparationDate(value: string, days: number) {
  const d = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(d.getTime()) || !Number.isFinite(days)) return "";
  d.setUTCDate(d.getUTCDate() - days);
  return maintenanceDate(d.toISOString().slice(0, 10));
}

export function maintenanceTaskStatus(plan: MaintenancePlan) {
  if (plan.issue?.task_state === "missing") return "Заявка удалена. Проверьте результат работы.";
  if (plan.issue?.task_state === "checklist_pending") return "Заявка в «Готово». Для завершения отметьте все пункты чек-листа.";
  if (plan.issue?.status === "done") return "Заявка выполнена.";
  if (plan.issue?.task_url) return "Заявка создана.";
  if (plan.issue) return plan.status === "active" && plan.auto_tasks ? "Заявка ожидает отправки." : "Отправка заявки приостановлена.";
  if (!plan.auto_tasks) return "Автоматическое создание заявок выключено.";
  if (plan.status !== "active") return "Автоматическое создание заявок приостановлено.";
  if (plan.automation_error) return "Заявка не создана. Исправьте указанную ошибку.";
  return `Заявка будет создана ${maintenanceDate(plan.prepare_date)}. Если дата уже наступила, создание займёт около минуты.`;
}
