/**
 * Оценка трудозатрат: хранится в минутах, вводится как «1н 3д 2ч 30м».
 * Рабочий день = 8 ч, неделя = 5 дней (как по умолчанию в Яндекс Трекере).
 */
export const MIN_PER_HOUR = 60;
export const MIN_PER_DAY = 8 * MIN_PER_HOUR;
export const MIN_PER_WEEK = 5 * MIN_PER_DAY;

const UNITS: Record<string, number> = {
  н: MIN_PER_WEEK,
  нед: MIN_PER_WEEK,
  w: MIN_PER_WEEK,
  д: MIN_PER_DAY,
  дн: MIN_PER_DAY,
  d: MIN_PER_DAY,
  ч: MIN_PER_HOUR,
  h: MIN_PER_HOUR,
  м: 1,
  мин: 1,
  m: 1,
};

/** «3д 2ч», «90м», «1,5ч», «45» (голое число — минуты) → минуты; пусто → null; ошибка → undefined. */
export function parseEstimate(raw: string): number | null | undefined {
  const text = raw.trim().toLowerCase().replace(/,/g, ".");
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) || undefined;
  const re = /(\d+(?:\.\d+)?)\s*([a-zа-я]+)/gy;
  let total = 0;
  let pos = 0;
  while (pos < text.length) {
    while (text[pos] === " ") pos++;
    if (pos >= text.length) break;
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) return undefined;
    const word = m[2]!;
    // «дня/дней/день», «часа/часов», «минут», «недели» — по первой букве
    const unit = UNITS[word] ?? (/^[a-zа-я]/.test(word) ? UNITS[word[0]!] : undefined);
    if (!unit) return undefined;
    total += Number(m[1]) * unit;
    pos = re.lastIndex;
  }
  const minutes = Math.round(total);
  return minutes > 0 ? minutes : undefined;
}

/** 1440 → «3д», 150 → «2ч 30м». */
export function formatEstimate(minutes: number): string {
  let left = Math.max(0, Math.round(minutes));
  const parts: string[] = [];
  for (const [label, size] of [
    ["н", MIN_PER_WEEK],
    ["д", MIN_PER_DAY],
    ["ч", MIN_PER_HOUR],
    ["м", 1],
  ] as const) {
    const n = Math.floor(left / size);
    if (n > 0) parts.push(`${n}${label}`);
    left -= n * size;
  }
  return parts.join(" ") || "0м";
}

/** Подсказка под полем: как сервис понял ввод. */
export function describeEstimate(raw: string): { ok: boolean; text: string } | null {
  const parsed = parseEstimate(raw);
  if (parsed === null) return null;
  if (parsed === undefined) return { ok: false, text: "Не понял. Примеры: 3д, 2ч 30м, 45м, 1н" };
  const hours = Math.round((parsed / MIN_PER_HOUR) * 10) / 10;
  return { ok: true, text: `Понял: ${formatEstimate(parsed)} (${hours} ч работы, день = 8 ч). Дедлайн ставится отдельно в «Срок»` };
}
