export type MaintenancePlan = {
  id: string; client_id: string; client_name: string; title: string;
  equipment_id: string | null; equipment_name: string;
  responsible_id: string | null; responsible_name: string;
  next_date: string; interval_months: number; prepare_days: number; prepare_date: string;
  checklist: string[]; note: string; status: string; state: string; version: number; can_edit: boolean;
  auto_tasks: boolean; department: string | null; automation_error: string | null;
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
