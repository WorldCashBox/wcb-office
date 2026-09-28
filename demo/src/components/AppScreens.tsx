import { FormEvent, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import { userById } from "../data/seed";
import { useDemo } from "../lib/demo-context";
import { DemoBanner } from "./DemoBanner";

export function Shell() {
  const { currentUser, setCurrentUserId, resetDemo, users } = useDemo();
  const navigate = useNavigate();

  if (!currentUser) return <Navigate to="/" replace />;

  function logout() {
    setCurrentUserId(null);
    navigate("/", { replace: true });
  }

  function onReset() {
    if (!window.confirm("Сбросить демо к исходным данным?")) return;
    resetDemo();
    navigate("/", { replace: true });
  }

  return (
    <div className="app">
      <DemoBanner />
      <div className="shell">
        <aside className="sidebar">
          <div className="sidebar__brand">
            <Link to="/tasks" className="brand">
              <span className="brand__world">World</span>
              <span className="brand__cash">Cashbox</span>
              <span className="brand__badge">Офис · демо</span>
            </Link>
          </div>
          <nav className="nav">
            <NavLink to="/tasks" className={({ isActive }) => (isActive ? "nav__link is-active" : "nav__link")}>
              Задачи
            </NavLink>
            <NavLink to="/deals" className={({ isActive }) => (isActive ? "nav__link is-active" : "nav__link")}>
              Сделки
            </NavLink>
          </nav>
          <div className="sidebar__foot">
            <button type="button" className="btn btn-ghost" onClick={onReset}>
              Сбросить демо
            </button>
            <button type="button" className="btn btn-ghost" onClick={logout}>
              Сменить роль
            </button>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div>
              <div className="topbar__title">Демо-компания</div>
              <div className="topbar__sub">
                {currentUser.title}: {currentUser.name}
                {currentUser.role === "manager"
                  ? " · видите только свои задачи и суммы сделок"
                  : " · видите все задачи и все суммы"}
              </div>
            </div>
            <label className="role-switch">
              Роль
              <select
                value={currentUser.id}
                onChange={(e) => setCurrentUserId(e.target.value)}
                aria-label="Переключить роль"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}: {u.name}
                  </option>
                ))}
              </select>
            </label>
          </header>
          <main className="content">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { users, setCurrentUserId, currentUser } = useDemo();
  const navigate = useNavigate();

  if (currentUser) return <Navigate to="/tasks" replace />;

  return (
    <div className="login-wrap">
      <DemoBanner />
      <div className="login-card">
        <div className="brand brand--login">
          <span className="brand__world">World</span>
          <span className="brand__cash">Cashbox</span>
          <span className="brand__badge">Офис · демо</span>
        </div>
        <h1>Демо Office</h1>
        <p className="lead">
          Выберите роль — покажем задачи и сделки так, как их видит руководитель или менеджер. Данные учебные,
          сохраняются только в этом браузере.
        </p>
        <div className="role-grid">
          {users.map((u) => (
            <button
              key={u.id}
              type="button"
              className="role-card"
              onClick={() => {
                setCurrentUserId(u.id);
                navigate("/tasks");
              }}
            >
              <span className="role-card__title">{u.title}</span>
              <span className="role-card__name">{u.name}</span>
              <span className="role-card__hint">
                {u.role === "boss" ? "Все сделки и суммы" : "Только свои сделки и суммы"}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TasksPage() {
  const { visibleTasks, currentUser, addTask, setTaskStatus } = useDemo();
  const [title, setTitle] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    addTask(title);
    setTitle("");
  }

  const statusLabel = {
    open: "Открыта",
    in_progress: "В работе",
    done: "Готово",
  } as const;

  return (
    <section>
      <div className="page-head">
        <h1>Задачи</h1>
        <p>
          {currentUser?.role === "boss"
            ? "Руководитель видит задачи всей команды."
            : "Менеджер видит только свои задачи."}
        </p>
      </div>

      <form className="compose" onSubmit={onSubmit}>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Новая задача…"
          aria-label="Название задачи"
        />
        <button className="btn btn-primary" type="submit">
          Поставить
        </button>
      </form>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Задача</th>
              <th>Исполнитель</th>
              <th>Срок</th>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {visibleTasks.map((t) => (
              <tr key={t.id}>
                <td>{t.title}</td>
                <td>{userById(t.assigneeId)?.name ?? "—"}</td>
                <td>{t.due}</td>
                <td>
                  <select
                    value={t.status}
                    onChange={(e) => setTaskStatus(t.id, e.target.value as typeof t.status)}
                    aria-label={`Статус: ${t.title}`}
                  >
                    {(Object.keys(statusLabel) as Array<keyof typeof statusLabel>).map((k) => (
                      <option key={k} value={k}>
                        {statusLabel[k]}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">Показано задач: {visibleTasks.length}. Смена статуса сохраняется в браузере.</p>
    </section>
  );
}

const STAGE_LABEL = {
  new: "Новая",
  talk: "В работе",
  proposal: "КП",
  won: "Успех",
  lost: "Отказ",
} as const;

export function DealsPage() {
  const { visibleDeals, currentUser, setDealStage, users } = useDemo();

  const total = visibleDeals.reduce((sum, d) => sum + d.amount, 0);

  return (
    <section>
      <div className="page-head">
        <h1>Сделки</h1>
        <p>
          {currentUser?.role === "boss"
            ? "Руководитель видит все сделки и все стоимости."
            : "Менеджер видит только свои сделки и свои суммы — чужие скрыты."}
        </p>
      </div>

      <div className="stat-row">
        <div className="stat">
          <div className="stat__label">Видимых сделок</div>
          <div className="stat__value">{visibleDeals.length}</div>
        </div>
        <div className="stat">
          <div className="stat__label">Сумма видимых</div>
          <div className="stat__value">{formatMoney(total)}</div>
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Сделка</th>
              <th>Клиент</th>
              <th>Ответственный</th>
              <th>Сумма</th>
              <th>Этап</th>
            </tr>
          </thead>
          <tbody>
            {visibleDeals.map((d) => (
              <tr key={d.id}>
                <td>{d.title}</td>
                <td>{d.client}</td>
                <td>{users.find((u) => u.id === d.ownerId)?.name ?? "—"}</td>
                <td className="money">{formatMoney(d.amount)}</td>
                <td>
                  <select
                    value={d.stage}
                    onChange={(e) => setDealStage(d.id, e.target.value as typeof d.stage)}
                    aria-label={`Этап: ${d.title}`}
                  >
                    {(Object.keys(STAGE_LABEL) as Array<keyof typeof STAGE_LABEL>).map((k) => (
                      <option key={k} value={k}>
                        {STAGE_LABEL[k]}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Переключите роль в шапке на другого менеджера — список и суммы изменятся. Это демонстрация прав доступа.
      </p>
    </section>
  );
}

function formatMoney(n: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(n);
}
