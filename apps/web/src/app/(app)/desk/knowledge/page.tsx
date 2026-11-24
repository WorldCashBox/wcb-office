"use client";

import { FormEvent, useEffect, useState } from "react";
import { api } from "@/lib/desk/api";

type Source = {
  id: string;
  title: string;
  kind: string;
  source_ref: string;
  chunk_count: number;
  created_at: string;
};

export default function KnowledgePage() {
  const [items, setItems] = useState<Source[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");

  async function load() {
    setItems(await api<Source[]>("/api/v1/desk/knowledge"));
  }

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e)));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await api("/api/v1/desk/knowledge", {
      method: "POST",
      body: JSON.stringify({ title, kind: "text", content, source_ref: "manual" }),
    });
    setTitle("");
    setContent("");
    await load();
  }

  return (
    <>
      <h1 className="page-title">База знаний</h1>
      <p className="page-sub">FAQ, прайс и playbook — отсюда первая линия берёт факты, а не выдумывает цены.</p>
      {error && <p className="error">{error}</p>}
      <div className="grid-2">
        <div className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Название</th>
                <th>Тип</th>
                <th>Чанки</th>
              </tr>
            </thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id}>
                  <td>{s.title}</td>
                  <td>{s.kind}</td>
                  <td>{s.chunk_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form className="card" onSubmit={onSubmit}>
          <h3 style={{ marginTop: 0 }}>Добавить текст</h3>
          <div className="field">
            <label>Заголовок</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="field">
            <label>Содержание</label>
            <textarea rows={12} value={content} onChange={(e) => setContent(e.target.value)} required />
          </div>
          <button className="btn" type="submit">
            Загрузить
          </button>
        </form>
      </div>
    </>
  );
}