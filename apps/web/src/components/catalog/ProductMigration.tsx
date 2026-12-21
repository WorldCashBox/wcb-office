"use client";

import { useState } from "react";
import { api } from "@/lib/api";

type Row = {
  entry_id: string; product_id: string | null; site_revision: string; control_version?: string;
  name: string; card_key: string; status: string; can_prepare: boolean; reasons: string[];
};
type Report = { items: Row[]; missing: string[] };
const base = "/api/v1/products/sites/worldcashbox/migration";
const tabs = {prepare: "С обменом СБИС", transfer: "Готовы к переносу", review: "Проверить", placed: "Перенесены"};
type Tab = keyof typeof tabs;
const reasons: Record<string, string> = {
  unresolved_draft: "Незавершённый черновик", missing_projection: "Нет записи Office",
  stale_projection: "Обновите справочник Office", unverified_version: "Версия не подтверждена",
  linked_group: "Связь с другой витриной", archived: "Архив", incompatible_fields: "Проверьте поля",
  pending_review: "Есть предложения СБИС", duplicate_code: "Код повторяется",
  duplicate_sbis: "ID СБИС повторяется", sbis_cutover: "Проверьте привязку СБИС",
};
function group(row: Row): Tab {
  if (row.status === "placed") return "placed";
  if (!row.control_version || !row.product_id) return "review";
  if (row.can_prepare) return "prepare";
  return row.status === "candidate" ? "transfer" : "review";
}

export function ProductMigration({onRefresh}: {onRefresh: () => void}) {
  const [report, setReport] = useState<Report>();
  const [tab, setTab] = useState<Tab>("prepare");
  const [offset, setOffset] = useState(0);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const rows = report?.items.filter(row => group(row) === tab) ?? [];
  const page = rows.slice(offset, offset + 100);
  const writable = tab === "prepare" || tab === "transfer";
  function move(next: Tab, start = 0) {
    setTab(next); setOffset(start); setIds([]);
  }
  async function run(write = false) {
    if (busy) return;
    const items = page.filter(r => ids.includes(r.entry_id)).map(
      ({entry_id, product_id, site_revision, control_version}) => ({entry_id, product_id, site_revision, control_version}));
    if (write && (!writable || !items.length || !window.confirm(tab === "prepare"
      ? "Отключить обмен со СБИС в CMS для выбранных карточек (" + items.length + ")? Он останется отключённым даже без переноса."
      : "Перенести товары в Office (" + items.length + ")? Обмен будет выключен. Старые остатки и коды СБИС останутся в CMS. Отменить перенос здесь нельзя."))) return;
    setBusy(true); setError(""); setMessage(""); setReport(undefined); setIds([]);
    try {
      if (write) {
        const result = await api<{prepared?: number; transferred?: number}>(base + "/" + tab, {
          method: "POST", body: JSON.stringify({items}),
        });
        const count = tab === "prepare" ? result.prepared : result.transferred;
        if (count !== items.length) throw new Error("Сверьте результат операции.");
        setMessage(tab === "prepare" ? "Обмен отключён у " + count + " карточек."
          : "Перенесено в Office — " + count + ". Проверьте черновики в CMS перед публикацией.");
        onRefresh();
      }
      const next = await api<Report>(base + "-preview", {cache: "no-store"});
      setReport(next);
      const groups = new Set(next.items.map(group));
      move(groups.has("transfer") ? "transfer" : groups.has("prepare") ? "prepare"
        : groups.has("review") ? "review" : "placed");
    } catch (e) {
      setError((e instanceof Error ? e.message : "Нет ответа сервера.") + " Повторите сверку.");
    } finally { setBusy(false); }
  }
  return <details>
    <summary>Перенос товаров WorldCashBox из CMS</summary>
    <p>Сначала отключите прежний обмен для выбранных товаров. После сверки подтвердите перенос в Office.
      Видимость и публикация не меняются.</p>
    <button className="btn btn-ghost" disabled={busy} onClick={() => void run()}>{busy ? "Обработка…" : "Сверить каталог"}</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {report && <>
      {!!report.missing.length && <details><summary>Нет в выгрузке CMS · {report.missing.length}</summary>
        {report.missing.map(id => <div key={id}>{id}</div>)}</details>}
      <div className="clients-toolbar">{(Object.keys(tabs) as Tab[]).map(t =>
        <button key={t} className={tab === t ? "btn btn-primary" : "btn btn-ghost"}
          aria-pressed={tab === t} onClick={() => move(t)}>{tabs[t]} · {report.items.filter(r => group(r) === t).length}</button>)}</div>
      {page.length > 0 && <>
        <div className="fin-table-wrap"><table className="fin-table">
          <thead><tr>{writable && <th><input type="checkbox" aria-label="Выбрать страницу" checked={ids.length === page.length}
            onChange={e => setIds(e.target.checked ? page.map(r => r.entry_id) : [])} /></th>}
            <th>Товар</th><th>Код</th>{tab === "review" && <th>Причины</th>}</tr></thead>
          <tbody>{page.map(r => <tr key={r.entry_id}>{writable && <td>
            <input type="checkbox" aria-label={r.name} checked={ids.includes(r.entry_id)}
              onChange={e => setIds(e.target.checked ? [...ids, r.entry_id] : ids.filter(id => id !== r.entry_id))} />
          </td>}<td>{r.name}</td><td>{r.card_key}</td>
            {tab === "review" && <td>{r.reasons.map(k => reasons[k] ?? k).join(", ") || "Проверьте версию CMS"}</td>}</tr>)}</tbody>
        </table></div>
        <div className="clients-toolbar">
          {writable && <button className="btn btn-primary" disabled={!ids.length} onClick={() => void run(true)}>
            {tab === "prepare" ? "Отключить обмен" : "Перенести в Office"} · {ids.length}</button>}
          <span>{offset + 1}–{offset + page.length} из {rows.length}</span>
          {offset > 0 && <button className="btn btn-ghost" onClick={() => move(tab, offset - 100)}>Назад</button>}
          {offset + 100 < rows.length && <button className="btn btn-ghost" onClick={() => move(tab, offset + 100)}>Далее</button>}
        </div>
      </>}
    </>}
  </details>;
}
