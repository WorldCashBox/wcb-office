"use client";

import Link from "next/link";
import { Project, Resource } from "@/lib/kb";
import { ProjectStack } from "@/components/kb/ProjectStack";

export type StackEntry = {
  project: Project;
  resources: Resource[];
};

export type StackSection = {
  scope: string;
  label: string;
  stacks: StackEntry[];
};

type Props = {
  sections: StackSection[];
  shown: number;
  total: number;
};

export function StackCatalog({ sections, shown, total }: Props) {
  if (!sections.length) {
    return <p className="empty-hint">Нет проектов по выбранному фильтру.</p>;
  }

  return (
    <div className="kb-stack-catalog-wrap">
      {total !== shown ? (
        <p className="muted kb-stack-stats" role="status">
          Показано {shown} из {total}
        </p>
      ) : null}
      {sections.map((section) => (
        <section key={section.scope} className={`kb-stack-section kb-stack-section--${section.scope}`}>
          <h2 className="kb-stack-section__title">{section.label}</h2>
          <ul className="kb-stack-catalog">
            {section.stacks.map(({ project, resources }) => (
              <li key={project.id} className="kb-stack-catalog__item">
                <details className="kb-stack-fold">
                  <summary className="kb-stack-fold__summary">
                    <span className="kb-stack-fold__main">
                      <span className="kb-stack-fold__title">{project.name}</span>
                      {project.summary ? (
                        <span className="kb-stack-fold__lead">{project.summary}</span>
                      ) : null}
                    </span>
                    <span className="kb-stack-fold__meta">
                      <span className="kb-stack-fold__count">{resources.length}</span>
                      <Link
                        href={`/kb/projects/${project.id}`}
                        className="btn btn-ghost kb-stack-fold__card-btn"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Карточка
                      </Link>
                    </span>
                  </summary>
                  <div className="kb-stack-fold__body">
                    <ProjectStack project={project} resources={resources} plain showHeader={false} />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
