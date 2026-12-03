"use client";

import { useEffect, useState } from "react";
import { api, type User } from "@/lib/api";
import { Shell } from "@/components/Shell";
import { productLabel, useProducts } from "@/lib/products";

const PAGE_SIZE = 50;

export default function ProductsPage() {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const result = useProducts(query, offset, PAGE_SIZE);
  const [canOpenEditor, setCanOpenEditor] = useState(false);
  useEffect(() => {
    let active = true;
    api<User>("/api/v1/auth/me", { skipAuthRedirect: true })
      .then((user) => {
        if (active) setCanOpenEditor(user.org_id === "wcb" && user.modules.includes("sites"));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);
  return (
    <Shell title="Товары">
      <section className="clients-tab" aria-label="Справочник товаров">
        <div className="clients-toolbar">
          <input className="input clients-toolbar__search" aria-label="Поиск товаров"
            placeholder="Название, код или ID в СБИС" value={query} maxLength={200}
            onChange={(event) => { setQuery(event.target.value); setOffset(0); }} />
          {canOpenEditor ? (
            <a className="btn btn-primary" href="https://sites.worldcashbox.ru/worldcashbox/products">Открыть редактор</a>
          ) : null}
        </div>
        {result?.page?.items.length ? (
          <div className="fin-table-wrap">
            <table className="fin-table">
              <thead><tr><th>Товар</th><th>Код</th></tr></thead>
              <tbody>{result.page.items.map((row) => (
                <tr key={row.id}><td>{productLabel(row)}</td><td>{row.code}</td></tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p role="status">{result?.error ?? (result ? "Товары не найдены" : "Загрузка товаров…")}</p>}
        <div className="clients-toolbar">
          {offset > 0 ? <button className="btn btn-ghost" type="button" onClick={() => setOffset(offset - PAGE_SIZE)}>Назад</button> : null}
          {result?.page?.has_more ? <button className="btn btn-ghost" type="button" onClick={() => setOffset(offset + PAGE_SIZE)}>Далее</button> : null}
        </div>
      </section>
    </Shell>
  );
}
