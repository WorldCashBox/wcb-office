"use client";

import { FormEvent, useEffect, useId, useState } from "react";
import { ChatColleague, ColleaguePicker } from "@/components/ChatRoomDialogs";
import { api, User } from "@/lib/api";
import { ChatDepartment, memberLabel, roomsPath } from "@/lib/messages";

const departmentPath = roomsPath + "/departments";

export function MessageDepartments({ me }: { me: User }) {
  const [open, setOpen] = useState(false);
  const [departments, setDepartments] = useState<ChatDepartment[] | null>(null);
  const [colleagues, setColleagues] = useState<ChatColleague[]>([]);
  const [selected, setSelected] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const titleId = useId();
  const selectId = useId();
  const current = departments?.find((department) => department.id === selected);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setDepartments(null);
    setProblem("");
    setNotice("");
    Promise.all([
      api<ChatDepartment[]>(departmentPath),
      api<ChatColleague[]>(roomsPath + "/contacts"),
    ]).then(([list, people]) => {
      if (cancelled) return;
      setDepartments(list);
      setSelected(list[0]?.id ?? "");
      setIds(list[0]?.user_ids ?? []);
      setColleagues([{ user_id: me.id, name: me.name }, ...people]);
    }).catch((err) => {
      if (!cancelled) setProblem(err instanceof Error ? err.message : "Не удалось загрузить отделы");
    });
    return () => { cancelled = true; };
  }, [me.id, me.name, open]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      const created = await api<ChatDepartment>(departmentPath, {
        method: "POST", body: JSON.stringify({ title: title.trim() }),
      });
      setDepartments((list) => [...(list ?? []), created]);
      setSelected(created.id);
      setIds(created.user_ids);
      setTitle("");
      setNotice("Отдел создан. Теперь можно назначить сотрудников.");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Не удалось создать отдел");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!current || busy) return;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      const saved = await api<ChatDepartment>(departmentPath + "/" + encodeURIComponent(current.id) + "/members", {
        method: "PUT", body: JSON.stringify({ user_ids: ids }),
      });
      setDepartments((list) => list?.map((department) => department.id === saved.id ? saved : department) ?? null);
      setIds(saved.user_ids);
      setNotice("Состав сохранён.");
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Не удалось сохранить состав");
    } finally {
      setBusy(false);
    }
  }

  const dirty = Boolean(current && (ids.length !== current.user_ids.length || ids.some((id) => !current.user_ids.includes(id))));

  return (
    <details className="people-departments" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Отделы</summary>
      {open && (
        <div className="people-departments__content">
          {problem && <p className="error" role="alert">{problem}</p>}
          {notice && <p className="empty-hint" role="status">{notice}</p>}
          {!departments && !problem && <p className="empty-hint">Загружаем…</p>}
          {departments && (
            <>
              <form onSubmit={create} className="people-departments__create">
                <label htmlFor={titleId}>Новый отдел</label>
                <input className="chat-dialog__input" id={titleId} value={title} maxLength={100}
                  onChange={(event) => setTitle(event.target.value)} placeholder="Например, Инженерный отдел" />
                <button className="btn" type="submit" disabled={busy || !title.trim()}>Создать отдел</button>
              </form>
              {current && (
                <form className="chat-dialog__form" onSubmit={save}>
                  <label htmlFor={selectId}>Отдел</label>
                  <select className="chat-dialog__input" id={selectId} value={selected} disabled={busy}
                    onChange={(event) => {
                      const next = departments.find((department) => department.id === event.target.value);
                      setSelected(event.target.value);
                      setIds(next?.user_ids ?? []);
                      setNotice("");
                    }}>
                    {departments.map((department) => <option key={department.id} value={department.id}>
                      {department.title} · {memberLabel(department.user_ids.length)}
                    </option>)}
                  </select>
                  <span>Участники чата отдела</span>
                  <ColleaguePicker key={selected} people={colleagues} ids={ids} onChange={setIds} />
                  <footer className="chat-dialog__foot">
                    <span className="empty-hint">При снятии назначения доступ к чату закрывается.</span>
                    <button className="btn" type="submit" disabled={busy || !dirty}>Сохранить состав</button>
                  </footer>
                </form>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}
