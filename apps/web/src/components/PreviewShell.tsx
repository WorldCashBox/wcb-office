"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { IconProfile } from "./NavIcons";
import { ThemeToggle, type AppShellNavItem } from "./wcb-shell";
import styles from "./PreviewShell.module.css";

const work = ["office", "board", "clients", "deals", "knowledge", "messages"];
const admin = ["users", "roles", "audit", "infra", "platform", "finance"];

export function PreviewShell({
  nav, title, extras, accountControls, name, onLogout, children, demo, motion,
}: {
  nav: AppShellNavItem[];
  title?: string;
  extras?: ReactNode;
  accountControls: ReactNode;
  name?: string;
  onLogout: () => void;
  children: ReactNode;
  demo: boolean;
  motion: boolean;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const active = nav.find((item) => item.active);
  const groups = [
    { label: "Моя работа", items: nav.filter((item) => work.includes(item.id)) },
    { label: "Инструменты", items: nav.filter((item) => item.id !== "profile" && !work.includes(item.id) && !admin.includes(item.id)) },
    { label: "Управление", items: nav.filter((item) => admin.includes(item.id)) },
  ];
  useEffect(() => {
    drawer.current?.close();
    accountMenu.current?.removeAttribute("open");
  }, [active?.id, title]);

  useEffect(() => {
    if (!motion || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = frame.current?.animate(
      [{ opacity: 0, clipPath: "circle(10% at 0 0)" }, { opacity: 1, clipPath: "circle(150% at 0 0)" }],
      { duration: 480, easing: "cubic-bezier(.2,.75,.25,1)" },
    );
    return () => animation?.cancel();
  }, [motion]);

  function navigation() {
    return (
      <>
        <Link className={styles.brand} href="/" onClick={() => drawer.current?.close()}>
          <img src="/brand/logo-icon.png" width={34} height={34} alt="" />
          <span>Office<small>WorldCashBox</small></span>
        </Link>
        <nav aria-label="Навигация офиса" className={styles.nav}>
          {groups.filter((group) => group.items.length).map(({ label, items }) => (
            <section key={label}>
              <h2>{label}</h2>
              {items.map((item) => {
                const content = <>{item.icon}<span>{item.label}</span>{item.badge != null && <b>{item.badge}</b>}{item.external && <small aria-hidden>↗</small>}</>;
                const click = () => { item.onSelect?.(); drawer.current?.close(); };
                return item.external ? (
                  <a key={item.id} href={item.href} target="_blank" rel="noopener noreferrer" onClick={click}>{content}</a>
                ) : (
                  <Link key={item.id} href={item.href ?? "/"} onClick={click} aria-current={item.active ? "page" : undefined}>{content}</Link>
                );
              })}
            </section>
          ))}
        </nav>
        <Link href="/profile#office-interface" className={styles.settings} onClick={() => drawer.current?.close()}>
          <IconProfile size={18} /> Настройки Office
        </Link>
      </>
    );
  }

  return (
    <div className={styles.shell} data-shell-motion={motion ? "on" : "off"}>
      <a href="#main-content" className="skip-link">Перейти к содержимому</a>
      <aside className={styles.sidebar}>{navigation()}</aside>
      <dialog className={styles.drawer} ref={drawer} aria-label="Навигация офиса">
        <button type="button" className={styles.close} onClick={() => drawer.current?.close()} aria-label="Закрыть меню">×</button>
        {navigation()}
      </dialog>
      <div className={styles.body} ref={frame}>
        <header className={styles.top}>
          <button className={styles.mobileMenu} type="button" aria-label="Открыть меню" onClick={() => drawer.current?.showModal()}>☰</button>
          <div className={styles.crumb}><strong>{title || active?.label || "Рабочее пространство"}</strong></div>
          {extras && <div className={styles.extra}>{extras}</div>}
          <div className={styles.tools}>
            {demo && <span>Демо</span>}
            {accountControls}
            <ThemeToggle storageKey="wcb_office_theme" />
            <details ref={accountMenu} className={styles.account} onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              accountMenu.current?.removeAttribute("open");
              accountMenu.current?.querySelector("summary")?.focus();
            }}>
              <summary aria-label="Меню профиля">
                <span aria-hidden>{name?.slice(0, 1).toUpperCase() || "О"}</span>
                <strong>{name || "Профиль"}</strong>
              </summary>
              <div>
                <Link href="/profile" onClick={() => accountMenu.current?.removeAttribute("open")}>Мой профиль</Link>
                <button type="button" onClick={onLogout}>Выйти</button>
              </div>
            </details>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="main">{children}</main>
      </div>
    </div>
  );
}
