"use client";

import Link from "next/link";
import { dependsOnLines, Project, Resource, resourceTypeLabel } from "@/lib/kb";

type StackResource = Resource & { outbound_links?: Resource["outbound_links"] };

type Props = {
  project: Project;
  resources: StackResource[];
  compact?: boolean;
  showHeader?: boolean;
};

export function ProjectStack({ project, resources, compact, showHeader = true }: Props) {
  const sorted = [...resources].sort((a, b) => {
    const ao = a.stack_order ?? 0;
    const bo = b.stack_order ?? 0;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name, "ru");
  });

  return (
    <article className={`kb-stack${compact ? " kb-stack--compact" : ""}`}>
      {showHeader ? (
        <header className="kb-stack__head">
          <div className="kb-stack__titles">
            <h2 className="kb-stack__title">
              <Link href={`/kb/projects/${project.id}`}>{project.name}</Link>
            </h2>
            {project.summary ? <p className="kb-stack__summary">{project.summary}</p> : null}
            {project.purpose ? <p className="kb-stack__purpose">{project.purpose}</p> : null}
          </div>
          <Link className="kb-stack__open" href={`/kb/projects/${project.id}`}>
            Открыть
          </Link>
        </header>
      ) : null}

      {sorted.length === 0 ? (
        <p className="empty-hint">В стеке пока нет ресурсов.</p>
      ) : (
        <ol className="kb-stack__list">
          {sorted.map((r) => {
            const hints = dependsOnLines(r.outbound_links);
            const open = r.url?.trim();
            const siteLabel =
              r.type === "panel" || r.type === "hosting" || r.type === "domain" ? "Кабинет" : "Сайт";
            return (
              <li key={r.id} className="kb-stack__item">
                <Link href={`/kb/resources/${r.id}`} className="kb-stack__main">
                  <span className="kb-stack__body">
                    <span className="kb-stack__type">{resourceTypeLabel(r.type)}</span>
                    <span className="kb-stack__name">{r.name}</span>
                    {hints.length > 0 ? (
                      <span className="kb-stack__deps">{hints.join(" · ")}</span>
                    ) : r.summary ? (
                      <span className="kb-stack__deps">{r.summary}</span>
                    ) : null}
                  </span>
                </Link>
                {open ? (
                  <a
                    className="kb-stack__action"
                    href={open}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {siteLabel}
                  </a>
                ) : (
                  <span className="kb-stack__action kb-stack__action--empty" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ol>
      )}
    </article>
  );
}
