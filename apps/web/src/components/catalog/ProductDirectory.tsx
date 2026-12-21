"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { type Product, productLabel, useProducts } from "@/lib/products";

import { ProductFields, readProductFields } from "./ProductFields";
import { ProductMigration } from "./ProductMigration";

const PAGE_SIZE = 50;

export function ProductDirectory({ canEdit = false, details = false, canMigrate = false }: {
  canEdit?: boolean; details?: boolean; canMigrate?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<Product | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const current = draft === "new" ? null : draft;
  const result = useProducts(query, offset, PAGE_SIZE, refresh, details);

  function open(row: typeof draft) {
    setError("");
    setNotice("");
    setDraft(row);
  }

  async function save(form: FormData | null) {
    if (!draft || busy || !canEdit) return;
    if (!form && (!current || !window.confirm("Архивировать «" + productLabel(current) +
      "»? Товар исчезнет из поиска. Существующие связи сохранятся."))) return;
    setBusy(true);
    setError("");
    try {
      const path = "/api/v1/products" + (current ? "/" + current.id : "") + (form ? "" : "/archive");
      const saved = await api<Product>(path, {
        method: current && form ? "PUT" : "POST",
        body: JSON.stringify({
          expected_revision: current?.local_revision,
          ...(form && readProductFields(form)),
        }),
      });
      setDraft(null);
      setNotice((form ? "Сохранено — " : "В архиве — ") + productLabel(saved));
      if (form) setQuery(saved.code.slice(0, 200));
      setOffset(0);
      setRefresh(n => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить товар.");
    } finally { setBusy(false); }
  }
  return (
      <section className="clients-tab" aria-label="Справочник товаров">
        {canMigrate && !draft && <ProductMigration onRefresh={() => setRefresh(n => n + 1)} />}
        <div className="clients-toolbar">
          <input className="input clients-toolbar__search" aria-label="Поиск товаров"
            placeholder="Название, код или ID в СБИС" value={query} maxLength={200}
            onChange={(event) => { setQuery(event.target.value); setOffset(0); }} />
          {canEdit && !draft && <button type="button" className="btn btn-primary"
            onClick={() => open("new")}>Добавить товар</button>}
        </div>
        {notice && <p role="status">{notice}</p>}
        {canEdit && draft && <form className="directory-editor" onSubmit={event => {
          event.preventDefault();
          void save(new FormData(event.currentTarget));
        }}>
          <strong>{current ? "Карточка товара" : "Новый товар организации"}</strong>
          <span>Товар доступен в Office. На сайтах он не появится автоматически.</span>
          <ProductFields key={current?.id ?? "new"} current={current} busy={busy} />
          {error && <span role="alert">{error}</span>}
          <div className="clients-toolbar">
            <button type="submit" className="btn btn-primary" disabled={busy}>Сохранить</button>
            <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => { open(null); setRefresh(n => n + 1); }}>Отмена</button>
            {current && <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => void save(null)}>В архив</button>}
          </div>
        </form>}
        {result?.page?.items.length ? (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead><tr><th>Товар</th><th>Код</th>{details && <><th>Цена</th><th>Остаток</th></>}<th>Источник</th>{canEdit && <th>Действия</th>}</tr></thead>
              <tbody>{result.page.items.map((row) => (
                <tr key={row.id}><td>{productLabel(row)}
                  {row.specifications && Object.keys(row.specifications).length > 0 && <details>
                    <summary>Характеристики</summary>
                    {Object.entries(row.specifications).map(([k, v]) => <div key={k}>{k} — {v}</div>)}
                  </details>}
                </td><td>{row.code}</td>
                  {details && <>
                    <td>{row.price == null ? "—" : Number(row.price).toLocaleString("ru-RU") + " ₽"}</td>
                    <td>{row.stock == null ? "—" : Number(row.stock).toLocaleString("ru-RU")}</td>
                  </>}
                  <td>{row.local_revision ? "Office" : "Sites"}</td>
                  {canEdit && <td>{row.local_revision ? <button className="btn btn-ghost" type="button"
                    disabled={!!draft} onClick={() => open(row)}>Изменить</button> : "Из каталога сайта"}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p role="status">{result?.error ?? (result ? "Товары не найдены" : "Загрузка товаров…")}</p>}
        <div className="clients-toolbar">
          {offset > 0 ? <button className="btn btn-ghost" type="button" onClick={() => setOffset(offset - PAGE_SIZE)}>Назад</button> : null}
          {result?.page?.has_more ? <button className="btn btn-ghost" type="button" onClick={() => setOffset(offset + PAGE_SIZE)}>Далее</button> : null}
        </div>
      </section>
  );
}
