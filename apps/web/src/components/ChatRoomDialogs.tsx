"use client";

import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/api";
import { ChatMember, ChatRoom, contactInitials, roomsPath } from "@/lib/messages";

export type ChatColleague = { user_id: string; name: string };

export function ChatDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return (
    <dialog className="chat-dialog" ref={dialog} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="chat-dialog__head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="chat__icon-btn" aria-label="Закрыть" onClick={onClose}>×</button>
      </header>
      {children}
    </dialog>
  );
}

export function ColleaguePicker({ people, ids, onChange }: {
  people: ChatColleague[]; ids: string[]; onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = people.filter((person) => person.name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru")));
  return (
    <>
      <input className="chat-dialog__input" placeholder="Найти коллегу" aria-label="Найти коллегу"
        value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="chat-dialog__people">
        {matches.length === 0 ? <p className="empty-hint">Коллег не найдено</p> : matches.map((person) => (
          <label key={person.user_id} className="chat-dialog__person">
            <span className="chat-chip__avatar" aria-hidden>{contactInitials(person.name)}</span>
            <span>{person.name}</span>
            <input type="checkbox" checked={ids.includes(person.user_id)}
              onChange={(event) => onChange(event.target.checked
                ? [...ids, person.user_id] : ids.filter((id) => id !== person.user_id))} />
          </label>
        ))}
      </div>
    </>
  );
}

export function CreateGroupDialog({ colleagues, onClose, onCreate }: {
  colleagues: ChatColleague[]; onClose: () => void; onCreate: (room: ChatRoom) => void;
}) {
  const [title, setTitle] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titleId = useId();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || !ids.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const room = await api<ChatRoom>(roomsPath + "/groups", {
        method: "POST", body: JSON.stringify({ title: title.trim(), user_ids: ids }),
      });
      if (open.current) onCreate(room);
    } catch (err) {
      if (open.current) setError(err instanceof Error ? err.message : "Не удалось создать группу");
    } finally {
      if (open.current) setBusy(false);
    }
  }

  return (
    <ChatDialog title="Новая группа" onClose={() => { if (!busy) onClose(); }}>
      <form className="chat-dialog__form" onSubmit={create}>
        <label htmlFor={titleId}>Название</label>
        <input className="chat-dialog__input" id={titleId} autoFocus maxLength={100}
          value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Например, Запуск сайта" />
        <span>Участники</span>
        <ColleaguePicker people={colleagues} ids={ids} onChange={setIds} />
        {error && <p className="chat__error" role="alert">{error}</p>}
        <footer className="chat-dialog__foot">
          <span className="empty-hint" aria-live="polite">Выбрано: {ids.length}</span>
          <button className="btn" type="submit" disabled={busy || !title.trim() || !ids.length}>Создать группу</button>
        </footer>
      </form>
    </ChatDialog>
  );
}

export function ChatMembersDialog({ room, colleagues, onClose, onChange, onLeave }: {
  room: ChatRoom; colleagues: ChatColleague[]; onClose: () => void;
  onChange: () => void; onLeave: () => void;
}) {
  const [members, setMembers] = useState<ChatMember[] | null>(null);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = encodeURIComponent(room.id);

  useEffect(() => {
    let cancelled = false;
    api<ChatMember[]>(roomsPath + "/rooms/" + id + "/members")
      .then((list) => { if (!cancelled) setMembers(list); })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "Не удалось загрузить участников"); });
    return () => { cancelled = true; };
  }, [id]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (selection === null || busy) return;
    setBusy(true);
    setError("");
    try {
      setMembers(await api<ChatMember[]>(roomsPath + "/groups/" + id + "/members", {
        method: "PUT", body: JSON.stringify({ user_ids: selection }),
      }));
      setSelection(null);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить состав");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    setError("");
    try {
      await api<void>(roomsPath + "/groups/" + id + "/membership", { method: "DELETE" });
      onLeave();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выйти из группы");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ChatDialog title="Участники" onClose={() => { if (!busy) onClose(); }}>
      <p className="chat-dialog__subtitle">{room.title}</p>
      {members === null && !error && <p className="empty-hint">Загружаем…</p>}
      {error && <p className="chat__error" role="alert">{error}</p>}
      {selection !== null ? (
        <form className="chat-dialog__form" onSubmit={save}>
          <ColleaguePicker people={colleagues} ids={selection} onChange={setSelection} />
          <footer className="chat-dialog__foot">
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setSelection(null)}>Отмена</button>
            <button className="btn" type="submit" disabled={busy}>Сохранить состав</button>
          </footer>
        </form>
      ) : members && (
        <>
          <div className="chat-dialog__people">
            {members.map((member) => (
              <div key={member.user_id} className="chat-dialog__person">
                <span className="chat-chip__avatar" aria-hidden>{contactInitials(member.name)}</span>
                <span>{member.name}</span>
                {member.is_owner && <small>Создатель</small>}
              </div>
            ))}
          </div>
          {room.kind === "group" && (
            <footer className="chat-dialog__foot">
              {confirmLeave ? <>
                <span className="empty-hint">После выхода история станет недоступна.</span>
                <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setConfirmLeave(false)}>Отмена</button>
                <button className="btn" type="button" disabled={busy} onClick={() => void leave()}>Подтвердить выход</button>
              </> : <>
                <button className="btn btn-ghost" type="button" onClick={() => setConfirmLeave(true)}>Выйти из группы</button>
                {room.can_manage && <button className="btn" type="button"
                  onClick={() => setSelection(members.filter((member) => !member.is_owner).map((member) => member.user_id))}>
                  Изменить состав
                </button>}
              </>}
            </footer>
          )}
        </>
      )}
    </ChatDialog>
  );
}
