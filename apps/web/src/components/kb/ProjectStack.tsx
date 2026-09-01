"use client";

import Link from "next/link";
import { Project, Resource, resourceTypeLabel } from "@/lib/kb";

type StackResource = Resource & { outbound_links?: Resource["outbound_links"] };

type Props = {
  project: Project;
  resources: StackResource[];
  /** Plain list without project card chrome (accordion body or project detail). */
  plain?: boolean;
  showHeader?: boolean;
};

export function ProjectStack({ project, resources, plain, showHeader = true }: Props) {
  const sorted = [...resources].sort((a, b) => {
    const ao = a.stack_order ?? 0;
    const bo = b.stack_order ?? 0;
    if (ao !== bo) return ao - bo;
    return a.name.localeCompare(b.name, "ru");
  });

  const rootClass = plain ? "kb-stack kb-stack--plain" : "kb-stack";

  return (
    <article className={rootClass}>
      {showHeader ? (
        <header className="kb-stack__head">
          <Link href={`/kb/projects/${project.id}`} className="kb-stack__hit">
            <h2 className="kb-stack__title">{project.name}</h2>
            {project.summary ? <p className="kb-stack__summary">{project.summary}</p> : null}
            {project.purpose ? <p className="kb-stack__purpose">{project.purpose}</p> : null}
          </Link>
        </header>
      ) : null}

      {sorted.length === 0 ? (
        <p className="empty-hint">В стеке пока нет ресурсов.</p>
      ) : (
        <ul className="kb-stack__list">
          {sorted.map((r) => {
            const open = r.url?.trim();
            return (
              <li key={r.id} className="kb-stack__item">
                <Link href={`/kb/resources/${r.id}`} className="kb-stack__main">
                  <span className="kb-stack__body">
                    <span className="kb-stack__name">{r.name}</span>
                    <span className="kb-stack__type">{resourceTypeLabel(r.type)}</span>
                  </span>
                </Link>
                {open ? (
                  <a className="kb-stack__action" href={open} target="_blank" rel="noreferrer">
                    Открыть
                  </a>
                ) : (
                  <span className="kb-stack__action kb-stack__action--empty" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
