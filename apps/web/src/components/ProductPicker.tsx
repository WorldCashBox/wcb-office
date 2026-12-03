"use client";

import { useState } from "react";
import { type Product, productLabel, useProducts } from "@/lib/products";
import styles from "./ProductPicker.module.css";

export function ProductPicker({ onPick }: { onPick: (product: Product) => void }) {
  const [query, setQuery] = useState("");
  const result = useProducts(query, 0, 15);
  return (
    <div className={styles.picker}>
      <input className="input" aria-label="Поиск товара" placeholder="Название или код"
        value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} />
      {result?.page?.items.length ? (
        <ul className={styles.results} aria-label="Товары">
          {result.page.items.map((row) => (
            <li key={row.id}>
              <button className="btn btn-ghost" type="button" onClick={() => onPick(row)}>
                {productLabel(row)} <small className="muted">{row.code}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : <p role="status">{result?.error ?? (result ? "Товары не найдены" : "Загрузка товаров…")}</p>}
      {result?.page?.has_more ? <p className="muted">Уточните запрос, чтобы найти нужный товар</p> : null}
    </div>
  );
}
